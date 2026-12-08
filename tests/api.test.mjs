// dev-server.mjs API 통합 테스트 (01_PLAN DoD 2, 02_TASKS 5.4-2).

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { after, before, describe, test } from 'node:test';
import { ACTIONS, ERRORS, FLAGS, SHAPES, TIME_RE } from './helpers/contract.mjs';
import { sessionSetCookie, startServer } from './helpers/server.mjs';

function expectOk(res) {
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.ok, true, res.text);
  assert.doesNotMatch(res.text, /pin_hash|pbkdf2_sha256/, '응답에 PIN 해시 노출');
  return res.json;
}

function expectError(res, code, field) {
  assert.equal(res.status, ERRORS[code][0], res.text);
  assert.equal(res.json?.ok, false, res.text);
  assert.equal(res.json.error.code, code, res.text);
  assert.equal(res.json.error.message, ERRORS[code][1]);
  if (field !== undefined) assert.equal(res.json.error.field, field, res.text);
  return res.json.error;
}

function expectShape(obj, name) {
  assert.deepEqual(Object.keys(obj).sort(), [...SHAPES[name]].sort(), `${name} 키 불일치`);
}

/** 서버 하나와 관리자 세션, 자주 쓰는 호출을 묶는다. */
async function setup() {
  const s = await startServer();
  const admin = await s.loginAdmin();
  const call = async (action, body, cookie = admin.cookie) => s.request(action, { body, cookie });
  const get = async (action, cookie = admin.cookie) => s.request(action, { cookie });
  const ok = async (action, body, cookie) => expectOk(await call(action, body, cookie));
  const makeUser = async (name, extra = {}) => {
    const { user } = await ok('user_create', { name, department_id: admin.user.department_id, pin: '1234', ...extra });
    return user;
  };
  const makeSession = async (name, extra = {}) => {
    const user = await makeUser(name, extra);
    return { user, cookie: (await s.login(user.id, '1234')).cookie };
  };
  const makeTeam = async (name, departmentId = admin.user.department_id) =>
    (await ok('team_create', { department_id: departmentId, name })).team;
  return { s, admin, call, get, ok, makeUser, makeSession, makeTeam };
}

describe('시드·로그인·세션', () => {
  let c;
  before(async () => {
    c = await setup();
  });
  after(async () => {
    await c?.s.stop();
  });

  test('시드: 관리부/관리자, 비민감 정보만 공개', async () => {
    const res = expectOk(await c.s.request('login_users'));
    assert.equal(res.departments.length, 1);
    assert.equal(res.users.length, 1);
    expectShape(res.departments[0], 'DepartmentBrief');
    expectShape(res.users[0], 'UserSummary');
    assert.equal(res.departments[0].name, '관리부');
    assert.equal(res.departments[0].sort_order, 1);
    assert.equal(res.users[0].name, '관리자');
    assert.equal(res.users[0].department_name, '관리부');
  });

  test('관리자/0000 로그인: UserDetail, 전체 권한 boolean, 시각 형식', () => {
    const user = c.admin.user;
    expectShape(user, 'UserDetail');
    assert.equal(user.is_admin, true);
    for (const f of FLAGS) assert.equal(user[f], true, f);
    assert.match(user.created_at, TIME_RE);
    assert.match(user.updated_at, TIME_RE);
  });

  test('쿠키 속성과 응답 헤더', async () => {
    const parts = c.admin.setCookie.split(';').map((p) => p.trim());
    assert.match(parts[0], /^taskstatus_session=[0-9a-f]{64}$/);
    for (const attr of ['Path=/', 'Max-Age=2592000', 'HttpOnly', 'SameSite=Lax']) {
      assert.ok(parts.includes(attr), `${attr} 누락: ${c.admin.setCookie}`);
    }
    assert.ok(!parts.some((p) => /^(Secure|Domain=)/i.test(p)), c.admin.setCookie);
    const res = await c.get('me');
    assert.equal(res.headers.get('content-type'), 'application/json; charset=utf-8');
    assert.equal(res.headers.get('cache-control'), 'no-store');
  });

  test('DB: 토큰은 SHA-256 만 저장, PIN 은 pbkdf2 포맷, 30일 만료', () => {
    const db = new DatabaseSync(c.s.dbPath);
    try {
      const token = c.admin.cookie.split('=')[1];
      const hash = crypto.createHash('sha256').update(token).digest('hex');
      const row = db.prepare('SELECT * FROM sessions WHERE token = ?').get(hash);
      assert.ok(row, '해시된 토큰 행이 없음');
      assert.equal(db.prepare('SELECT COUNT(*) AS c FROM sessions WHERE token = ?').get(token).c, 0);
      assert.match(row.expires_at, TIME_RE);
      const ttl = (Date.parse(row.expires_at) - Date.parse(row.created_at)) / 1000;
      assert.ok(Math.abs(ttl - 2592000) <= 2, `ttl=${ttl}`);
      const { pin_hash: pinHash } = db.prepare('SELECT pin_hash FROM users').get();
      assert.match(pinHash, /^pbkdf2_sha256\$60000\$[A-Za-z0-9+/]{22}==\$[A-Za-z0-9+/]{43}=$/);
    } finally {
      db.close();
    }
  });

  test('me: 최상위 needsReviewCount 정수, user 객체 형태는 그대로, login 응답 불변', async () => {
    const body = expectOk(await c.get('me'));
    assert.deepEqual(Object.keys(body).sort(), ['needsReviewCount', 'ok', 'user']);
    assert.equal(body.needsReviewCount, 0);
    expectShape(body.user, 'UserDetail');
    const login = await c.s.request('login', { body: { user_id: body.user.id, pin: '0000' } });
    assert.deepEqual(Object.keys(expectOk(login)).sort(), ['ok', 'user']);
  });

  test('me 200 → logout → me 401, 쿠키 삭제', async () => {
    const session = await c.s.loginAdmin();
    expectOk(await c.get('me', session.cookie));
    const out = await c.call('logout', {}, session.cookie);
    expectOk(out);
    assert.deepEqual(out.json, { ok: true });
    assert.match(sessionSetCookie(out.headers), /^taskstatus_session=;.*Max-Age=0/);
    expectError(await c.get('me', session.cookie), 'unauthorized');
    // 다른 세션은 유지
    expectOk(await c.get('me'));
  });

  test('세션 없이 logout(빈 본문 포함)도 200', async () => {
    expectOk(await c.s.request('logout', { raw: '' }));
    expectOk(await c.s.request('logout', { body: {} }));
  });

  test('잘못된 PIN·없는 사용자는 같은 401, 타입 오류는 400', async () => {
    const id = c.admin.user.id;
    const wrong = await c.s.request('login', { body: { user_id: id, pin: '9999' } });
    const missing = await c.s.request('login', { body: { user_id: 999999, pin: '0000' } });
    expectError(wrong, 'invalid_credentials');
    expectError(missing, 'invalid_credentials');
    assert.deepEqual(wrong.json, missing.json);
    assert.equal(sessionSetCookie(wrong.headers), null);
    // login 의 pin 은 형식 검증 없이 비교 (문자열·32자 이하)
    expectError(await c.s.request('login', { body: { user_id: id, pin: 'abc' } }), 'invalid_credentials');
    expectError(await c.s.request('login', { body: { user_id: id, pin: '' } }), 'invalid_credentials');
    expectError(await c.s.request('login', { body: { user_id: id, pin: '1'.repeat(32) } }), 'invalid_credentials');
    expectError(await c.s.request('login', { body: { user_id: id, pin: '1'.repeat(33) } }), 'validation_error', 'pin');
    expectError(await c.s.request('login', { body: { user_id: id, pin: 0 } }), 'validation_error', 'pin');
    expectError(await c.s.request('login', { body: { user_id: String(id), pin: '0000' } }), 'validation_error', 'user_id');
    expectError(await c.s.request('login', { body: {} }), 'validation_error', 'user_id');
  });

  test('형식이 틀리거나 만료된 세션 쿠키는 401, 만료 행은 삭제', async () => {
    for (const cookie of ['taskstatus_session=abc', `taskstatus_session=${'a'.repeat(64)}`, 'taskstatus_session=']) {
      expectError(await c.get('me', cookie), 'unauthorized');
    }
    const session = await c.s.loginAdmin();
    const hash = crypto.createHash('sha256').update(session.cookie.split('=')[1]).digest('hex');
    const db = new DatabaseSync(c.s.dbPath);
    try {
      db.prepare("UPDATE sessions SET expires_at = '2000-01-01T00:00:00Z' WHERE token = ?").run(hash);
      expectError(await c.get('me', session.cookie), 'unauthorized');
      assert.equal(db.prepare('SELECT COUNT(*) AS c FROM sessions WHERE token = ?').get(hash).c, 0);
    } finally {
      db.close();
    }
  });

  test('재기동해도 시드는 멱등, 세션·데이터 유지', async () => {
    await c.s.restart();
    const res = expectOk(await c.s.request('login_users'));
    assert.equal(res.departments.length, 1);
    assert.equal(res.users.length, 1);
    expectOk(await c.get('me'));
  });
});

describe('공통 규칙: action·메서드·본문·검사 순서', () => {
  let c;
  let plain;
  before(async () => {
    c = await setup();
    plain = await c.makeSession('일반');
  });
  after(async () => {
    await c?.s.stop();
  });

  test('없는·누락 action 404 unknown_action', async () => {
    for (const action of ['nope', '', '__proto__', 'constructor', 'toString', null]) {
      expectError(await c.s.request(action), 'unknown_action');
    }
  });

  test('36개 action: 반대 메서드는 405', async () => {
    for (const [action, [method]] of Object.entries(ACTIONS)) {
      const other = method === 'GET' ? 'POST' : 'GET';
      const res = await c.s.request(action, { method: other, raw: other === 'POST' ? '{}' : undefined });
      assert.equal(res.status, 405, `${action} ${other}: ${res.text}`);
      expectError(res, 'method_not_allowed');
    }
    expectError(await c.s.request('me', { method: 'PUT' }), 'method_not_allowed');
    expectError(await c.s.request('team_delete', { method: 'DELETE' }), 'method_not_allowed');
  });

  test('미인증 요청은 공개 action 외 전부 401', async () => {
    for (const [action, [method, perm]] of Object.entries(ACTIONS)) {
      if (perm === 'public') continue;
      const res = await c.s.request(action, { method, raw: method === 'POST' ? '{}' : undefined });
      assert.equal(res.status, 401, `${action}: ${res.text}`);
      expectError(res, 'unauthorized');
    }
  });

  test('POST 본문 형식 위반은 400 invalid_json', async () => {
    const bad = [
      { raw: '{}', headers: { 'Content-Type': 'text/plain' } },
      { raw: 'name=a', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } },
      { raw: '{' },
      { raw: '[]' },
      { raw: '[1]' },
      { raw: 'null' },
      { raw: '1' },
      { raw: '"a"' },
      { raw: new Uint8Array([0x7b, 0x22, 0xff, 0x22, 0x3a, 0x31, 0x7d]) },
      { raw: `{"name":"${'a'.repeat(1048576)}"}` },
    ];
    for (const o of bad) {
      expectError(await c.s.request('department_create', { ...o, cookie: c.admin.cookie }), 'invalid_json');
    }
    expectOk(
      await c.s.request('logout', { raw: '{}', headers: { 'Content-Type': 'application/json; charset=utf-8' } }),
    );
  });

  test('검사 순서: 본문 → 인증 → 권한 → 필드', async () => {
    expectError(await c.s.request('user_create', { raw: '{' }), 'invalid_json');
    expectError(await c.s.request('user_create', { body: {} }), 'unauthorized');
    expectError(await c.call('user_create', {}, plain.cookie), 'forbidden');
    expectError(await c.call('team_update', { team_id: 'x' }, plain.cookie), 'forbidden');
    expectError(await c.call('user_create', {}), 'validation_error');
  });

  test('dev-server: 다른 경로는 404 not_found, /api/ 는 처리', async () => {
    expectError(await c.s.request('me', { path: '/nope' }), 'not_found');
    expectOk(await c.s.request('login_users', { path: '/api/' }));
  });

  test('id 는 양의 JSON 정수만 허용', async () => {
    for (const bad of ['1', 0, -1, 1.5, true, null, 2147483648, [1], {}]) {
      expectError(await c.call('team_delete', { team_id: bad }), 'validation_error', 'team_id');
    }
    expectError(await c.call('team_delete', { team_id: 2147483647 }), 'not_found', 'team_id');
  });
});

describe('관리자: 부서·사용자·권한', () => {
  let c;
  let plain;
  before(async () => {
    c = await setup();
    plain = await c.makeSession('일반', Object.fromEntries(FLAGS.map((f) => [f, true])));
  });
  after(async () => {
    await c?.s.stop();
  });

  test('비관리자는 모든 can_* 를 가져도 관리자 action(12~18, feedback_update_status) 403', async () => {
    const adminActions = Object.entries(ACTIONS).filter(([, [, perm]]) => perm === 'admin');
    assert.equal(adminActions.length, 8);
    const bodies = {
      department_create: { name: '침입' },
      department_update: { department_id: c.admin.user.department_id, name: '침입' },
      department_delete: { department_id: c.admin.user.department_id },
      user_create: { name: '침입', department_id: c.admin.user.department_id, pin: '1234', is_admin: true },
      user_update: { user_id: plain.user.id, is_admin: true },
      user_delete: { user_id: c.admin.user.id },
      feedback_update_status: { feedback_id: 1, status: 'done' },
    };
    for (const [action] of adminActions) {
      const res = action === 'admin_users' ? await c.get(action, plain.cookie) : await c.call(action, bodies[action], plain.cookie);
      expectError(res, 'forbidden');
    }
    const res = expectOk(await c.get('admin_users'));
    assert.equal(res.users.length, 2);
    assert.equal(res.users.find((u) => u.id === plain.user.id).is_admin, false);
  });

  test('부서 CRUD·집계·정렬·중복·이름 경계값', async () => {
    const { department: dev } = await c.ok('department_create', { name: '  개발부  ' });
    expectShape(dev, 'Department');
    assert.equal(dev.name, '개발부');
    assert.equal(dev.sort_order, 2);
    assert.equal(dev.user_count, 0);
    assert.equal(dev.team_count, 0);
    expectError(await c.call('department_create', { name: '개발부' }), 'duplicate_name', 'name');
    for (const name of ['', '   ', 'a'.repeat(51), 1, null, undefined]) {
      expectError(await c.call('department_create', { name }), 'validation_error', 'name');
    }
    const { department: emoji } = await c.ok('department_create', { name: '😀'.repeat(50) });
    assert.equal([...emoji.name].length, 50);
    expectError(await c.call('department_create', { name: '😀'.repeat(51) }), 'validation_error', 'name');

    const { department: renamed } = await c.ok('department_update', { department_id: dev.id, name: '연구부' });
    assert.equal(renamed.name, '연구부');
    expectError(await c.call('department_update', { department_id: dev.id, name: '관리부' }), 'duplicate_name', 'name');
    expectOk(await c.call('department_update', { department_id: dev.id, name: '연구부' }));
    const { department: moved } = await c.ok('department_update', { department_id: dev.id, sort_order: 0 });
    assert.equal(moved.sort_order, 0);
    assert.equal(moved.name, '연구부');
    for (const sortOrder of [-1, 1.5, '1']) {
      expectError(await c.call('department_update', { department_id: dev.id, sort_order: sortOrder }), 'validation_error', 'sort_order');
    }
    expectError(await c.call('department_update', { department_id: 999999, name: 'x' }), 'not_found', 'department_id');
    const board = expectOk(await c.get('board'));
    assert.equal(board.departments[0].id, dev.id, 'sort_order 0 부서가 맨 앞');

    await c.ok('department_delete', { department_id: dev.id });
    await c.ok('department_delete', { department_id: emoji.id });
    expectError(await c.call('department_delete', { department_id: dev.id }), 'not_found', 'department_id');
  });

  test('department_not_empty: 사용자·팀 수를 details 로 반환', async () => {
    const { department } = await c.ok('department_create', { name: '비지않음' });
    const team = await c.makeTeam('팀하나', department.id);
    let error = expectError(await c.call('department_delete', { department_id: department.id }), 'department_not_empty');
    assert.deepEqual(error.details, { user_count: 0, team_count: 1, project_count: 0 });
    const { user } = await c.ok('user_create', { name: '소속원', department_id: department.id, pin: '1234' });
    await c.ok('team_delete', { team_id: team.id });
    error = expectError(await c.call('department_delete', { department_id: department.id }), 'department_not_empty');
    assert.deepEqual(error.details, { user_count: 1, team_count: 0, project_count: 0 });
    await c.ok('user_delete', { user_id: user.id });
    await c.ok('department_delete', { department_id: department.id });
  });

  test('사용자 생성: 6개 플래그 저장과 me 반영, 플래그는 true/false/0/1', async () => {
    for (const flag of FLAGS) {
      const session = await c.makeSession(`단독-${flag}`, { [flag]: true });
      const { user } = expectOk(await c.get('me', session.cookie));
      expectShape(user, 'UserDetail');
      assert.equal(user.is_admin, false);
      for (const f of FLAGS) assert.equal(user[f], f === flag, `${flag}: ${f}`);
      // 해제 후 즉시 me 반영
      await c.ok('user_update', { user_id: session.user.id, [flag]: 0 });
      assert.equal(expectOk(await c.get('me', session.cookie)).user[flag], false);
      await c.ok('user_update', { user_id: session.user.id, [flag]: 1 });
      assert.equal(expectOk(await c.get('me', session.cookie)).user[flag], true);
    }
    for (const bad of ['true', 2, 'yes', {}]) {
      expectError(await c.call('user_update', { user_id: plain.user.id, can_team_edit: bad }), 'validation_error', 'can_team_edit');
      expectError(await c.call('user_update', { user_id: plain.user.id, is_admin: bad }), 'validation_error', 'is_admin');
    }
  });

  test('is_admin 이면 can_* 강제 true, 해제 시 유지 또는 요청값 적용', async () => {
    const forced = await c.makeUser('강제', { is_admin: true, ...Object.fromEntries(FLAGS.map((f) => [f, false])) });
    assert.equal(forced.is_admin, true);
    for (const f of FLAGS) assert.equal(forced[f], true, f);
    // 관리자 상태에서 플래그를 끄려 해도 true 유지
    const still = (await c.ok('user_update', { user_id: forced.id, can_team_edit: false })).user;
    assert.equal(still.can_team_edit, true);
    const demoted = (await c.ok('user_update', { user_id: forced.id, is_admin: false, can_team_delete: false })).user;
    assert.equal(demoted.is_admin, false);
    assert.equal(demoted.can_team_delete, false);
    assert.equal(demoted.can_team_edit, true);
    const promoted = (await c.ok('user_update', { user_id: forced.id, is_admin: 1 })).user;
    assert.equal(promoted.can_team_delete, true);
    await c.ok('user_delete', { user_id: forced.id });
  });

  test('사용자 이름·PIN·부서 검증, null 은 변경 없음', async () => {
    const dept = c.admin.user.department_id;
    for (const pin of ['123', '1234567', 'abcd', '1234\n', ' 1234', '１２３４', 1234, '', undefined]) {
      expectError(await c.call('user_create', { name: 'PIN검증', department_id: dept, pin }), 'invalid_pin', 'pin');
    }
    const six = await c.makeUser('여섯자리', { pin: '123456' });
    await c.s.login(six.id, '123456');
    expectError(await c.call('user_update', { user_id: six.id, pin: '12' }), 'invalid_pin', 'pin');
    expectError(await c.call('user_create', { name: '여섯자리', department_id: dept, pin: '1234' }), 'duplicate_name', 'name');
    expectError(await c.call('user_create', { name: ' 관리자 ', department_id: dept, pin: '1234' }), 'duplicate_name', 'name');
    expectError(await c.call('user_create', { name: '새사람', department_id: 999999, pin: '1234' }), 'not_found', 'department_id');
    expectError(await c.call('user_update', { user_id: six.id, name: '관리자' }), 'duplicate_name', 'name');
    expectError(await c.call('user_update', { user_id: six.id, department_id: 999999 }), 'not_found', 'department_id');
    expectError(await c.call('user_update', { user_id: 999999, name: 'x' }), 'not_found', 'user_id');
    expectError(await c.call('user_delete', { user_id: 999999 }), 'not_found', 'user_id');

    const { department } = await c.ok('department_create', { name: '이동부서' });
    const moved = (await c.ok('user_update', { user_id: six.id, name: '이름변경', department_id: department.id })).user;
    assert.equal(moved.name, '이름변경');
    assert.equal(moved.department_name, '이동부서');
    const same = (await c.ok('user_update', { user_id: six.id, name: null, department_id: null, pin: null, is_admin: null })).user;
    assert.deepEqual(same, moved);
    await c.s.login(six.id, '123456');
  });

  test('last_admin(해제·삭제)·cannot_delete_self', async () => {
    const adminId = c.admin.user.id;
    expectError(await c.call('user_update', { user_id: adminId, is_admin: false }), 'last_admin');
    // 유일한 관리자 본인 삭제는 cannot_delete_self 가 우선
    expectError(await c.call('user_delete', { user_id: adminId }), 'cannot_delete_self');
    assert.equal(expectOk(await c.get('me')).user.is_admin, true);

    const second = await c.makeSession('둘째관리자', { is_admin: true });
    expectError(await c.call('user_delete', { user_id: second.user.id }, second.cookie), 'cannot_delete_self');
    // 다른 관리자가 있으면 본인 해제 허용
    await c.ok('user_update', { user_id: second.user.id, is_admin: false }, second.cookie);
    expectError(await c.get('admin_users', second.cookie), 'forbidden');
    expectError(await c.call('user_update', { user_id: adminId, is_admin: false }), 'last_admin');
    await c.ok('user_delete', { user_id: second.user.id });
  });

  test('두 관리자가 동시에 서로를 해제해도 관리자는 1명 이상 남는다', async () => {
    const other = await c.makeSession('동시관리자', { is_admin: true });
    const results = await Promise.all([
      c.call('user_update', { user_id: other.user.id, is_admin: false }),
      c.call('user_update', { user_id: c.admin.user.id, is_admin: false }, other.cookie),
    ]);
    assert.equal(results.filter((r) => r.status === 200).length, 1, results.map((r) => r.text).join(' | '));
    const db = new DatabaseSync(c.s.dbPath);
    try {
      assert.equal(db.prepare('SELECT COUNT(*) AS c FROM users WHERE is_admin = 1').get().c, 1);
      // 이후 테스트를 위해 원래 관리자 복구
      db.prepare('UPDATE users SET is_admin = 1 WHERE id = ?').run(c.admin.user.id);
    } finally {
      db.close();
    }
  });
});

describe('PIN 변경·재설정과 세션 무효화', () => {
  let c;
  before(async () => {
    c = await setup();
  });
  after(async () => {
    await c?.s.stop();
  });

  test('change_pin: 검증 오류, 이전 PIN 401·새 PIN 200, 다른 세션만 삭제', async () => {
    const current = await c.makeSession('변경자');
    const other = (await c.s.login(current.user.id, '1234')).cookie;
    expectError(await c.call('change_pin', { current_pin: '9999', new_pin: '5678' }, current.cookie), 'wrong_current_pin', 'current_pin');
    expectError(await c.call('change_pin', { current_pin: '1234', new_pin: '56' }, current.cookie), 'invalid_pin', 'new_pin');
    expectError(await c.call('change_pin', { new_pin: '5678' }, current.cookie), 'validation_error', 'current_pin');
    expectOk(await c.get('me', other));
    const res = await c.call('change_pin', { current_pin: '1234', new_pin: '5678' }, current.cookie);
    expectOk(res);
    assert.deepEqual(res.json, { ok: true });
    expectOk(await c.get('me', current.cookie));
    expectError(await c.get('me', other), 'unauthorized');
    expectOk(await c.get('me'));
    expectError(await c.s.request('login', { body: { user_id: current.user.id, pin: '1234' } }), 'invalid_credentials');
    await c.s.login(current.user.id, '5678');
  });

  test('관리자 PIN 재설정: 대상 세션 전부 삭제, 본인 재설정은 현재 세션 유지', async () => {
    const target = await c.makeSession('대상');
    await c.ok('user_update', { user_id: target.user.id, pin: '4321' });
    expectError(await c.get('me', target.cookie), 'unauthorized');
    await c.s.login(target.user.id, '4321');
    expectOk(await c.get('me'));

    const adminOther = (await c.s.loginAdmin()).cookie;
    await c.ok('user_update', { user_id: c.admin.user.id, pin: '2468' });
    expectOk(await c.get('me'));
    expectError(await c.get('me', adminOther), 'unauthorized');
  });
});

describe('팀·구성원 배치', () => {
  let c;
  let creator;
  let editor;
  let deleter;
  let nobody;
  before(async () => {
    c = await setup();
    creator = await c.makeSession('생성권한', { can_team_create: true });
    editor = await c.makeSession('수정권한', { can_team_edit: true });
    deleter = await c.makeSession('삭제권한', { can_team_delete: true });
    nobody = await c.makeSession('권한없음', { can_project_create: true, can_project_edit: true, can_project_delete: true });
  });
  after(async () => {
    await c?.s.stop();
  });

  test('권한 교차 검증: 해당 플래그만 200, 나머지 403 (데이터 불변)', async () => {
    const team = await c.makeTeam('권한팀');
    const dept = c.admin.user.department_id;
    const cases = [
      ['team_create', creator, () => ({ department_id: dept, name: '생성됨' })],
      ['team_update', editor, () => ({ team_id: team.id, name: '권한팀2' })],
      ['team_member_add', editor, () => ({ team_id: team.id, user_id: nobody.user.id })],
      ['team_member_remove', editor, () => ({ team_id: team.id, user_id: nobody.user.id })],
      ['team_delete', deleter, () => ({ team_id: team.id })],
    ];
    for (const [action, allowed, body] of cases) {
      for (const who of [creator, editor, deleter, nobody].filter((w) => w !== allowed)) {
        const before = expectOk(await c.get('board')).teams;
        expectError(await c.call(action, body(), who.cookie), 'forbidden');
        assert.deepEqual(expectOk(await c.get('board')).teams, before, `${action} 403 후 데이터 변경`);
      }
      expectOk(await c.call(action, body(), allowed.cookie));
    }
  });

  test('열람은 권한 없는 사용자도 가능, UserSummary 만 노출', async () => {
    const board = expectOk(await c.get('board', nobody.cookie));
    for (const d of board.departments) expectShape(d, 'Department');
    for (const u of board.users) expectShape(u, 'UserSummary');
    for (const t of board.teams) expectShape(t, 'Team');
    assert.ok(Array.isArray(board.teams));
  });

  test('team_create: sort_order, 중복(같은 부서만), 참조·이름 검증', async () => {
    const { department } = await c.ok('department_create', { name: '팀부서' });
    const first = await c.makeTeam('  알파 ', department.id);
    expectShape(first, 'Team');
    assert.equal(first.name, '알파');
    assert.equal(first.sort_order, 1);
    assert.equal(first.leader_user_id, null);
    assert.deepEqual(first.member_ids, []);
    assert.equal((await c.makeTeam('베타', department.id)).sort_order, 2);
    expectError(await c.call('team_create', { department_id: department.id, name: '알파' }), 'duplicate_name', 'name');
    await c.makeTeam('알파');
    expectError(await c.call('team_create', { department_id: 999999, name: 'x' }), 'not_found', 'department_id');
    expectError(await c.call('team_create', { department_id: department.id, name: ' ' }), 'validation_error', 'name');
    expectError(await c.call('team_create', { name: 'x' }), 'validation_error', 'department_id');
  });

  test('1인 다팀 배치, 재배치 멱등, 팀장 지정·해제·제거 시 NULL', async () => {
    const a = await c.makeTeam('A팀');
    const b = await c.makeTeam('B팀');
    const person = await c.makeUser('겸직');
    const second = await c.makeUser('둘째');
    const addA = await c.ok('team_member_add', { team_id: a.id, user_id: person.id });
    assert.equal(addA.added, true);
    const addB = await c.ok('team_member_add', { team_id: b.id, user_id: person.id });
    assert.equal(addB.added, true);
    assert.deepEqual(addB.team.member_ids, [person.id]);
    const again = await c.ok('team_member_add', { team_id: a.id, user_id: person.id });
    assert.equal(again.added, false);
    assert.deepEqual(again.team.member_ids, [person.id]);
    assert.equal(again.team.updated_at, addA.team.updated_at, '변경 없으면 updated_at 유지');
    await c.ok('team_member_add', { team_id: a.id, user_id: second.id });

    expectError(await c.call('team_update', { team_id: a.id, leader_user_id: nobody.user.id }), 'leader_not_member', 'leader_user_id');
    expectError(await c.call('team_update', { team_id: a.id, leader_user_id: 999999 }), 'leader_not_member', 'leader_user_id');
    expectError(await c.call('team_update', { team_id: a.id, leader_user_id: '1' }), 'validation_error', 'leader_user_id');
    expectError(await c.call('team_update', { team_id: 999999, leader_user_id: person.id }), 'not_found', 'team_id');

    let { team } = await c.ok('team_update', { team_id: a.id, leader_user_id: person.id });
    assert.equal(team.leader_user_id, person.id);
    ({ team } = await c.ok('team_update', { team_id: a.id }));
    assert.equal(team.leader_user_id, person.id, '필드 없으면 변경 없음');
    ({ team } = await c.ok('team_update', { team_id: a.id, name: 'A팀개명' }));
    assert.equal(team.leader_user_id, person.id, '이름만 바꾸면 팀장 유지');
    expectError(await c.call('team_update', { team_id: a.id, name: 'B팀' }), 'duplicate_name', 'name');
    ({ team } = await c.ok('team_update', { team_id: a.id, leader_user_id: null }));
    assert.equal(team.leader_user_id, null);
    await c.ok('team_update', { team_id: a.id, leader_user_id: person.id });

    // 다른 팀원 제거는 팀장에 영향 없음
    let removed = await c.ok('team_member_remove', { team_id: a.id, user_id: second.id });
    assert.equal(removed.removed, true);
    assert.equal(removed.team.leader_user_id, person.id);
    removed = await c.ok('team_member_remove', { team_id: a.id, user_id: person.id });
    assert.equal(removed.removed, true);
    assert.equal(removed.team.leader_user_id, null);
    assert.deepEqual(removed.team.member_ids, []);
    removed = await c.ok('team_member_remove', { team_id: a.id, user_id: person.id });
    assert.equal(removed.removed, false);

    for (const action of ['team_member_add', 'team_member_remove']) {
      expectError(await c.call(action, { team_id: 999999, user_id: person.id }), 'not_found', 'team_id');
      expectError(await c.call(action, { team_id: a.id, user_id: 999999 }), 'not_found', 'user_id');
    }
    const teamB = expectOk(await c.get('board')).teams.find((t) => t.id === b.id);
    assert.deepEqual(teamB.member_ids, [person.id], '다른 팀 배치는 유지');
  });

  test('사용자 삭제 시 모든 팀 구성원·팀장·세션 정리, 팀 삭제 시 구성원 행 삭제', async () => {
    const a = await c.makeTeam('정리A');
    const b = await c.makeTeam('정리B');
    const leaving = await c.makeSession('퇴사자');
    for (const t of [a, b]) {
      await c.ok('team_member_add', { team_id: t.id, user_id: leaving.user.id });
      await c.ok('team_update', { team_id: t.id, leader_user_id: leaving.user.id });
    }
    await c.ok('user_delete', { user_id: leaving.user.id });
    const board = expectOk(await c.get('board'));
    for (const t of board.teams.filter((x) => [a.id, b.id].includes(x.id))) {
      assert.equal(t.leader_user_id, null);
      assert.ok(!t.member_ids.includes(leaving.user.id));
    }
    expectError(await c.get('me', leaving.cookie), 'unauthorized');

    await c.ok('team_member_add', { team_id: a.id, user_id: nobody.user.id });
    await c.ok('team_delete', { team_id: a.id });
    expectError(await c.call('team_delete', { team_id: a.id }), 'not_found', 'team_id');
    const db = new DatabaseSync(c.s.dbPath);
    try {
      assert.equal(db.prepare('SELECT COUNT(*) AS c FROM team_members WHERE team_id = ?').get(a.id).c, 0);
      assert.equal(db.prepare('SELECT COUNT(*) AS c FROM sessions WHERE user_id = ?').get(leaving.user.id).c, 0);
      assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    } finally {
      db.close();
    }
  });

  test('동시 요청: 같은 이름 팀 생성은 1건만, 같은 구성원 추가는 added 1회', async () => {
    const dept = c.admin.user.department_id;
    const created = await Promise.all(Array.from({ length: 8 }, () => c.call('team_create', { department_id: dept, name: '동시팀' })));
    assert.equal(created.filter((r) => r.status === 200).length, 1);
    for (const r of created.filter((x) => x.status !== 200)) expectError(r, 'duplicate_name', 'name');
    const teamId = created.find((r) => r.status === 200).json.team.id;
    const added = await Promise.all(
      Array.from({ length: 8 }, () => c.call('team_member_add', { team_id: teamId, user_id: nobody.user.id })),
    );
    assert.equal(added.filter((r) => expectOk(r).added).length, 1);
    assert.equal(c.s.stderr().includes('[dev-server] error'), false, c.s.stderr());
  });
});
