// 프로젝트·파트·흐름 연결·팀 상태 API 통합 테스트 (01_PLAN DoD 2, 02_TASKS 2·5·7.4-4).
// 기대값은 02_TASKS 계약에서 옮겨 적었다.

import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { after, before, describe, test } from 'node:test';
import { wouldCreateCycle } from '../src/partStatus.js';
import { ERRORS, FLAGS, PART_STATUSES, SHAPES, TIME_RE, VECTOR } from './helpers/contract.mjs';
import { SCHEMA_V1_SQL } from './helpers/schema-v1.mjs';
import { startServer } from './helpers/server.mjs';

const OLD_TIME = '2000-01-01T00:00:00Z';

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

/**
 * 서버 하나 + 부서 2개(own: 개발부, other: 영업부) + 자주 쓰는 호출.
 * 관리자는 시드 부서(관리부) 소속이다.
 */
async function setup() {
  const s = await startServer();
  const admin = await s.loginAdmin();
  const call = (action, body, who = admin) => s.request(action, { body, cookie: who.cookie });
  const ok = async (action, body, who) => expectOk(await call(action, body, who));
  const list = async (who = admin) => expectOk(await s.request('projects', { cookie: who.cookie }));
  const rawDetail = (projectId, who = admin) => s.request(`project_detail&project_id=${projectId}`, { cookie: who.cookie });
  const detail = async (projectId, who) => expectOk(await rawDetail(projectId, who));
  const own = (await ok('department_create', { name: '개발부' })).department;
  const other = (await ok('department_create', { name: '영업부' })).department;

  const makeSession = async (name, department, flags = []) => {
    const extra = Object.fromEntries(flags.map((f) => [f, true]));
    const { user } = await ok('user_create', { name, department_id: department.id, pin: '1234', ...extra });
    return { user, cookie: (await s.login(user.id, '1234')).cookie };
  };
  const makeProject = async (name, department = own, extra = {}) =>
    (await ok('project_create', { department_id: department.id, name, ...extra })).project;
  const makePart = async (project, name, extra = {}) =>
    (await ok('part_create', { project_id: project.id, name, ...extra })).part;
  const makeTeam = async (name, department = own, leader = null) => {
    const { team } = await ok('team_create', { department_id: department.id, name });
    if (leader) {
      await ok('team_member_add', { team_id: team.id, user_id: leader.user.id });
      await ok('team_update', { team_id: team.id, leader_user_id: leader.user.id });
    }
    return team;
  };
  const withDb = (fn) => {
    const db = new DatabaseSync(s.dbPath);
    try {
      db.exec('PRAGMA busy_timeout = 5000;');
      return fn(db);
    } finally {
      db.close();
    }
  };
  const count = (sql, ...params) => withDb((db) => Number(db.prepare(sql).get(...params).c));

  return { s, admin, own, other, call, ok, list, rawDetail, detail, makeSession, makeProject, makePart, makeTeam, withDb, count };
}

function useServer(assign) {
  let c;
  before(async () => {
    c = await setup();
    await assign(c);
  });
  after(async () => {
    assert.equal(c?.s.stderr().includes('[dev-server] error'), false, c?.s.stderr());
    await c?.s.stop();
  });
}

describe('프로젝트 CRUD 권한·검증·정렬', () => {
  let c;
  let creator;
  let editor;
  let deleter;
  let nobody;
  useServer(async (ctx) => {
    c = ctx;
    creator = await c.makeSession('생성', c.own, ['can_project_create']);
    editor = await c.makeSession('수정', c.own, ['can_project_edit']);
    deleter = await c.makeSession('삭제', c.own, ['can_project_delete']);
    nobody = await c.makeSession('무권한', c.own, ['can_team_create', 'can_team_edit', 'can_team_delete']);
  });

  test('권한 교차: 해당 플래그와 관리자만 200, 나머지 403 (데이터 불변)', async () => {
    const project = await c.makeProject('권한대상');
    const everyone = [creator, editor, deleter, nobody];
    const cases = [
      ['project_create', creator, () => ({ department_id: c.own.id, name: '생성됨' })],
      ['project_update', editor, () => ({ project_id: project.id, description: '수정됨' })],
      ['project_delete', deleter, () => ({ project_id: project.id })],
    ];
    for (const [action, allowed, body] of cases) {
      for (const who of everyone.filter((w) => w !== allowed)) {
        const beforeList = (await c.list()).projects;
        expectError(await c.call(action, body(), who), 'forbidden');
        assert.deepEqual((await c.list()).projects, beforeList, `${action} 403 후 데이터 변경`);
      }
      expectOk(await c.call(action, body(), allowed));
    }
    const mine = await c.makeProject('관리자작업', c.other);
    await c.ok('project_update', { project_id: mine.id, name: '관리자수정' });
    await c.ok('project_delete', { project_id: mine.id });
  });

  test('파트·연결·배치 편집은 can_project_edit 만 가능 (403 은 존재 여부와 무관)', async () => {
    const project = await c.makeProject('편집대상');
    const a = await c.makePart(project, 'A');
    const b = await c.makePart(project, 'B');
    const team = await c.makeTeam('편집팀');
    const bodies = {
      part_create: { project_id: project.id, name: 'C' },
      part_update: { project_id: project.id, part_id: a.id, name: 'A2' },
      part_delete: { project_id: project.id, part_id: a.id },
      edge_create: { project_id: project.id, from_part_id: a.id, to_part_id: b.id },
      edge_delete: { project_id: project.id, edge_id: 1 },
      part_team_add: { project_id: project.id, part_id: a.id, team_id: team.id },
      part_team_remove: { project_id: project.id, part_id: a.id, team_id: team.id },
      part_team_move: { project_id: project.id, from_part_id: a.id, to_part_id: b.id, team_id: team.id },
    };
    for (const [action, body] of Object.entries(bodies)) {
      for (const who of [creator, deleter, nobody]) {
        expectError(await c.call(action, body, who), 'forbidden');
        expectError(await c.call(action, { ...body, project_id: 999999 }, who), 'forbidden');
      }
    }
    const result = await c.detail(project.id);
    assert.deepEqual(result.parts.map((p) => p.name), ['A', 'B']);
    assert.deepEqual([result.edges, result.part_teams], [[], []]);
  });

  test('열람은 권한 없는 사용자도 가능, 응답 키·타입·빈 배열', async () => {
    const project = await c.makeProject('  열람용  ', c.own, { description: '  설명  ' });
    expectShape(project, 'Project');
    assert.equal(project.name, '열람용');
    assert.equal(project.description, '설명');
    assert.equal(project.is_secret, false);
    assert.equal(project.created_by, c.admin.user.id);
    assert.equal(project.department_name, '개발부');
    assert.equal(project.part_count, 0);
    assert.match(project.created_at, TIME_RE);
    assert.match(project.updated_at, TIME_RE);

    const result = await c.detail(project.id, nobody);
    assert.deepEqual(Object.keys(result).sort(), ['departments', 'edges', 'ok', 'part_teams', 'parts', 'project', 'teams']);
    expectShape(result.project, 'Project');
    assert.deepEqual([result.parts, result.edges, result.part_teams], [[], [], []]);
    for (const d of result.departments) expectShape(d, 'DepartmentBrief');
    for (const t of result.teams) expectShape(t, 'TeamBrief');
    const listed = await c.list(nobody);
    assert.deepEqual(Object.keys(listed).sort(), ['departments', 'ok', 'projects']);
    for (const p of listed.projects) expectShape(p, 'Project');
    for (const d of listed.departments) expectShape(d, 'DepartmentBrief');
  });

  test('project_create: 검증·참조·중복·경계값·정렬 번호', async () => {
    const dept = (await c.ok('department_create', { name: '검증부' })).department;
    const create = (extra) => c.call('project_create', { department_id: dept.id, name: '이름', ...extra });
    for (const name of ['', '   ', 'a'.repeat(51), 1, null, undefined]) {
      expectError(await create({ name }), 'validation_error', 'name');
    }
    for (const description of [1, {}, ['x'], 'a'.repeat(501), '😀'.repeat(501)]) {
      expectError(await create({ description }), 'validation_error', 'description');
    }
    for (const isSecret of ['true', 2, 'yes', {}]) {
      expectError(await create({ is_secret: isSecret }), 'validation_error', 'is_secret');
    }
    for (const departmentId of ['1', 0, -1, 1.5, 2147483648, undefined]) {
      expectError(await create({ department_id: departmentId }), 'validation_error', 'department_id');
    }
    expectError(await create({ department_id: 999999 }), 'not_found', 'department_id');

    const first = (await c.ok('project_create', { department_id: dept.id, name: '😀'.repeat(50), description: '😀'.repeat(500) })).project;
    assert.equal(first.sort_order, 1);
    assert.equal([...first.description].length, 500);
    const second = (await c.ok('project_create', { department_id: dept.id, name: '둘째', is_secret: 1 })).project;
    assert.equal(second.sort_order, 2);
    assert.equal(second.is_secret, true);
    assert.equal(second.description, '');
    expectError(await create({ name: ' 둘째 ' }), 'duplicate_name', 'name');
    await c.makeProject('둘째', c.own);
  });

  test('project_update: 부분 수정, 빈 요청은 현재값, 중복 409, 부서 이동 무시', async () => {
    const a = await c.makeProject('갱신A');
    const b = await c.makeProject('갱신B');
    assert.deepEqual((await c.ok('project_update', { project_id: a.id })).project, a);
    const renamed = (await c.ok('project_update', { project_id: a.id, name: '갱신A2' })).project;
    assert.equal(renamed.description, a.description);
    const secret = (await c.ok('project_update', { project_id: a.id, is_secret: true, department_id: c.other.id })).project;
    assert.equal(secret.is_secret, true);
    assert.equal(secret.name, '갱신A2');
    assert.equal(secret.department_id, c.own.id, '부서 이동은 지원하지 않는다');
    assert.equal((await c.ok('project_update', { project_id: a.id, is_secret: 0 })).project.is_secret, false);
    await c.ok('project_update', { project_id: b.id, name: '갱신B' });
    expectError(await c.call('project_update', { project_id: b.id, name: '갱신A2' }), 'duplicate_name', 'name');
    expectError(await c.call('project_update', { project_id: b.id, description: 1 }), 'validation_error', 'description');
    expectError(await c.call('project_update', { project_id: 999999, name: 'x' }), 'project_not_found', 'project_id');
    expectError(await c.call('project_delete', { project_id: 999999 }), 'project_not_found', 'project_id');
    expectError(await c.call('project_delete', {}), 'validation_error', 'project_id');
  });

  test('project_detail 쿼리 project_id 검증', async () => {
    const bad = ['', '&project_id=', '&project_id=0', '&project_id=01', '&project_id=-1', '&project_id=1.0',
      '&project_id=abc', '&project_id=1%20', '&project_id=1%0A', '&project_id=2147483648', '&project_id=9999999999',
      '&project_id=10000000000', '&project_id[]=1'];
    for (const query of bad) {
      const res = await c.s.request(`project_detail${query}`, { cookie: c.admin.cookie });
      assert.equal(res.status, 400, `${query}: ${res.text}`);
      expectError(res, 'validation_error', 'project_id');
    }
    expectError(await c.rawDetail(2147483647), 'project_not_found', 'project_id');
    expectError(await c.s.request('project_detail'), 'unauthorized');
  });

  test('목록 정렬: 부서 sort_order → 프로젝트 sort_order·id', async () => {
    const x = (await c.ok('department_create', { name: '정렬X' })).department;
    const y = (await c.ok('department_create', { name: '정렬Y' })).department;
    const x1 = await c.makeProject('나중이름', x);
    const y1 = await c.makeProject('y1', y);
    const x2 = await c.makeProject('가장먼저', x);
    await c.ok('department_update', { department_id: y.id, sort_order: 0 });
    const ids = (await c.list()).projects.map((p) => p.id);
    assert.equal(ids[0], y1.id);
    assert.ok(ids.indexOf(x1.id) < ids.indexOf(x2.id));
  });
});

describe('비밀모드', () => {
  let c;
  let insider;
  let insiderPlain;
  let outsider;
  let outsiderLeader;
  let secret;
  let open;
  let partA;
  let partB;
  let edge;
  let team;
  let outsideTeam;
  useServer(async (ctx) => {
    c = ctx;
    const all = ['can_project_create', 'can_project_edit', 'can_project_delete'];
    insider = await c.makeSession('내부편집', c.own, all);
    insiderPlain = await c.makeSession('내부일반', c.own);
    outsider = await c.makeSession('외부전권', c.other, FLAGS);
    outsiderLeader = await c.makeSession('외부팀장', c.other);
    secret = await c.makeProject('비밀', c.own, { is_secret: true });
    open = await c.makeProject('공개', c.own);
    partA = await c.makePart(secret, 'A');
    partB = await c.makePart(secret, 'B');
    edge = (await c.ok('edge_create', { project_id: secret.id, from_part_id: partA.id, to_part_id: partB.id })).edge;
    team = await c.makeTeam('내부팀', c.own);
    outsideTeam = await c.makeTeam('외부팀', c.other, outsiderLeader);
    await c.ok('part_team_add', { project_id: secret.id, part_id: partA.id, team_id: team.id });
    await c.ok('part_team_add', { project_id: secret.id, part_id: partA.id, team_id: outsideTeam.id });
  });

  test('같은 부서 사용자·관리자는 목록·상세 조회 가능', async () => {
    for (const who of [c.admin, insider, insiderPlain]) {
      assert.ok((await c.list(who)).projects.some((p) => p.id === secret.id && p.is_secret === true));
      const result = await c.detail(secret.id, who);
      assert.equal(result.parts.length, 2);
      assert.equal(result.part_teams.length, 2);
    }
  });

  test('타 부서 비관리자: 목록 미노출, 공개 프로젝트는 열람', async () => {
    for (const who of [outsider, outsiderLeader]) {
      const res = await c.s.request('projects', { cookie: who.cookie });
      const ids = expectOk(res).projects.map((p) => p.id);
      assert.ok(!ids.includes(secret.id));
      assert.ok(ids.includes(open.id));
      await c.detail(open.id, who);
    }
  });

  test('타 부서 비관리자: 모든 프로젝트 범위 action 이 404, 없는 프로젝트와 응답이 같다', async () => {
    const snapshot = await c.detail(secret.id);
    const requests = (projectId) => ({
      project_update: { project_id: projectId, name: '침입' },
      project_delete: { project_id: projectId },
      part_create: { project_id: projectId, name: '침입' },
      part_update: { project_id: projectId, part_id: partA.id, name: '침입' },
      part_delete: { project_id: projectId, part_id: partA.id },
      edge_create: { project_id: projectId, from_part_id: partB.id, to_part_id: partA.id },
      edge_delete: { project_id: projectId, edge_id: edge.id },
      part_team_add: { project_id: projectId, part_id: partB.id, team_id: team.id },
      part_team_remove: { project_id: projectId, part_id: partA.id, team_id: team.id },
      part_team_move: { project_id: projectId, from_part_id: partA.id, to_part_id: partB.id, team_id: team.id },
      part_team_status: { project_id: projectId, part_id: partA.id, team_id: team.id, status: 'done' },
    });
    const missing = requests(999999);
    for (const [action, body] of Object.entries(requests(secret.id))) {
      const hidden = await c.call(action, body, outsider);
      expectError(hidden, 'project_not_found', 'project_id');
      assert.deepEqual(hidden.json, (await c.call(action, missing[action], outsider)).json, action);
    }
    const hidden = await c.rawDetail(secret.id, outsider);
    expectError(hidden, 'project_not_found', 'project_id');
    assert.deepEqual(hidden.json, (await c.rawDetail(999999, outsider)).json);
    // 없는 하위 대상이어도 비밀모드 판정이 먼저
    expectError(await c.call('part_update', { project_id: secret.id, part_id: 999999 }, outsider), 'project_not_found');
    assert.deepEqual(await c.detail(secret.id), snapshot, '차단된 요청이 데이터를 바꿨다');
  });

  test('타 부서 팀장은 자기 팀이 배치돼 있어도 비밀 프로젝트 상태 변경 404', async () => {
    expectError(
      await c.call('part_team_status', { project_id: secret.id, part_id: partA.id, team_id: outsideTeam.id, status: 'done' }, outsiderLeader),
      'project_not_found',
      'project_id',
    );
  });

  test('공개 프로젝트 id 로 비밀 프로젝트의 파트·엣지를 조작할 수 없다', async () => {
    const openPart = await c.makePart(open, '공개파트');
    const base = { project_id: open.id };
    expectError(await c.call('part_update', { ...base, part_id: partA.id, name: '침입' }, outsider), 'not_found', 'part_id');
    expectError(await c.call('part_delete', { ...base, part_id: partA.id }, outsider), 'not_found', 'part_id');
    expectError(await c.call('edge_delete', { ...base, edge_id: edge.id }, outsider), 'not_found', 'edge_id');
    expectError(await c.call('edge_create', { ...base, from_part_id: partA.id, to_part_id: openPart.id }, outsider), 'not_found', 'from_part_id');
    expectError(await c.call('edge_create', { ...base, from_part_id: openPart.id, to_part_id: partA.id }, outsider), 'not_found', 'to_part_id');
    expectError(await c.call('part_team_add', { ...base, part_id: partA.id, team_id: team.id }, outsider), 'not_found', 'part_id');
    expectError(await c.call('part_team_remove', { ...base, part_id: partA.id, team_id: team.id }, outsider), 'not_found', 'part_id');
    expectError(await c.call('part_team_move', { ...base, from_part_id: partA.id, to_part_id: openPart.id, team_id: team.id }, outsider), 'not_found', 'from_part_id');
    expectError(await c.call('part_team_move', { ...base, from_part_id: openPart.id, to_part_id: partA.id, team_id: team.id }, outsider), 'not_found', 'to_part_id');
    expectError(await c.call('part_team_status', { ...base, part_id: partA.id, team_id: team.id, status: 'done' }), 'not_found', 'part_id');
    assert.equal((await c.detail(secret.id)).parts.length, 2);
  });

  test('비관리자의 타 부서 비밀 생성·전환은 403, 일반 생성·관리자는 허용', async () => {
    expectError(await c.call('project_create', { department_id: c.own.id, name: '밖에서비밀', is_secret: true }, outsider), 'forbidden');
    const made = (await c.ok('project_create', { department_id: c.own.id, name: '밖에서공개' }, outsider)).project;
    assert.equal(made.created_by, outsider.user.id);
    expectError(await c.call('project_update', { project_id: made.id, is_secret: true }, outsider), 'forbidden');
    assert.equal((await c.detail(made.id)).project.is_secret, false);
    await c.ok('project_update', { project_id: made.id, is_secret: false, name: '이름은변경가능' }, outsider);
    await c.ok('project_create', { department_id: c.other.id, name: '자기부서비밀', is_secret: true }, outsider);
    await c.ok('project_create', { department_id: c.other.id, name: '관리자비밀', is_secret: true });
    await c.ok('project_update', { project_id: made.id, is_secret: true });
    expectError(await c.rawDetail(made.id, outsider), 'project_not_found');
  });

  test('부서 이동은 다음 요청부터 열람 범위에 반영', async () => {
    const mover = await c.makeSession('이동자', c.other);
    expectError(await c.rawDetail(secret.id, mover), 'project_not_found');
    await c.ok('user_update', { user_id: mover.user.id, department_id: c.own.id });
    await c.detail(secret.id, mover);
    await c.ok('user_update', { user_id: mover.user.id, department_id: c.other.id });
    expectError(await c.rawDetail(secret.id, mover), 'project_not_found');
  });
});

describe('파트와 흐름(DAG)', () => {
  let c;
  let project;
  let a;
  let b;
  let c1;
  let d;
  useServer(async (ctx) => {
    c = ctx;
    project = await c.makeProject('흐름');
    a = await c.makePart(project, 'A');
    b = await c.makePart(project, 'B');
    c1 = await c.makePart(project, 'C');
    d = await c.makePart(project, 'D');
  });

  const link = (from, to) => c.call('edge_create', { project_id: project.id, from_part_id: from.id, to_part_id: to.id });

  test('1→N 분기, N→1 병합', async () => {
    for (const [from, to] of [[a, b], [a, c1], [b, d], [c1, d]]) {
      const res = expectOk(await link(from, to));
      assert.equal(res.created, true);
      expectShape(res.edge, 'PartEdge');
      assert.deepEqual([res.edge.from_part_id, res.edge.to_part_id, res.edge.project_id], [from.id, to.id, project.id]);
    }
    const { edges } = await c.detail(project.id);
    assert.equal(edges.length, 4);
    assert.deepEqual(edges.map((e) => e.id), edges.map((e) => e.id).sort((x, y) => x - y));
  });

  test('자기참조·2단계·3단계 순환 409 edge_cycle, 중복은 created:false', async () => {
    const before = (await c.detail(project.id)).edges;
    for (const [from, to] of [[a, a], [d, d], [b, a], [d, b], [d, a]]) {
      expectError(await link(from, to), 'edge_cycle', 'to_part_id');
    }
    const again = expectOk(await link(a, b));
    assert.equal(again.created, false);
    assert.equal(again.edge.id, before[0].id);
    assert.deepEqual((await c.detail(project.id)).edges, before);
    assert.equal(expectOk(await link(a, d)).created, true, '건너뛰는 연결은 순환이 아니다');
  });

  test('edge_create 참조·타입 검증, 타 프로젝트 파트는 404 not_found', async () => {
    const elsewhere = await c.makeProject('다른흐름');
    const foreign = await c.makePart(elsewhere, '외부');
    expectError(await link(foreign, a), 'not_found', 'from_part_id');
    expectError(await link(a, foreign), 'not_found', 'to_part_id');
    expectError(await link(foreign, foreign), 'not_found', 'from_part_id');
    expectError(await link({ id: 999999 }, a), 'not_found', 'from_part_id');
    expectError(await link(a, { id: '1' }), 'validation_error', 'to_part_id');
    expectError(await link({ id: 0 }, a), 'validation_error', 'from_part_id');
  });

  test('edge_delete: 다른 프로젝트 id 로는 404, 삭제 후 반대 방향 연결 가능', async () => {
    const p = await c.makeProject('삭제흐름');
    const x = await c.makePart(p, 'x');
    const y = await c.makePart(p, 'y');
    const { edge } = await c.ok('edge_create', { project_id: p.id, from_part_id: x.id, to_part_id: y.id });
    expectError(await c.call('edge_delete', { project_id: project.id, edge_id: edge.id }), 'not_found', 'edge_id');
    expectOk(await c.call('edge_delete', { project_id: p.id, edge_id: edge.id }));
    expectError(await c.call('edge_delete', { project_id: p.id, edge_id: edge.id }), 'not_found', 'edge_id');
    await c.ok('edge_create', { project_id: p.id, from_part_id: y.id, to_part_id: x.id });
  });

  test('무작위 연결 120회: 서버 판정과 프론트 wouldCreateCycle 이 일치', async () => {
    const p = await c.makeProject('무작위');
    const parts = [];
    for (let i = 0; i < 7; i += 1) parts.push(await c.makePart(p, `n${i}`));
    let seed = 20261208;
    const random = (n) => {
      seed = (seed * 48271) % 2147483647;
      return seed % n;
    };
    const edges = [];
    let rejected = 0;
    for (let i = 0; i < 120; i += 1) {
      const from = parts[random(parts.length)].id;
      const to = parts[random(parts.length)].id;
      const expected = wouldCreateCycle(edges, from, to);
      const res = await c.call('edge_create', { project_id: p.id, from_part_id: from, to_part_id: to });
      assert.equal(res.status, expected ? 409 : 200, `${from}→${to}: ${res.text}`);
      if (expected) rejected += 1;
      else if (res.json.created) edges.push(res.json.edge);
    }
    assert.ok(edges.length > 5 && rejected > 5, `edges=${edges.length} rejected=${rejected}`);
  });

  test('동시 요청: A→B 와 B→A 는 하나만 성공, 같은 엣지는 created 1회', async () => {
    const p = await c.makeProject('동시흐름');
    const x = await c.makePart(p, 'x');
    const y = await c.makePart(p, 'y');
    const z = await c.makePart(p, 'z');
    const make = (from, to) => c.call('edge_create', { project_id: p.id, from_part_id: from.id, to_part_id: to.id });
    const opposite = await Promise.all([make(x, y), make(y, x)]);
    assert.deepEqual(opposite.map((r) => r.status).sort(), [200, 409]);
    const same = await Promise.all(Array.from({ length: 6 }, () => make(x, z)));
    assert.equal(same.filter((r) => expectOk(r).created).length, 1);
    assert.equal((await c.detail(p.id)).edges.length, 2);
  });

  test('part_create/update: 좌표·설명 경계값, 이름 중복 허용, 정렬', async () => {
    const p = await c.makeProject('좌표');
    const first = await c.makePart(p, '  같은이름 ');
    expectShape(first, 'Part');
    assert.deepEqual([first.name, first.description, first.pos_x, first.pos_y, first.sort_order], ['같은이름', '', 0, 0, 1]);
    const second = await c.makePart(p, '같은이름', { pos_x: 20000, pos_y: 20000, description: 'a'.repeat(500) });
    assert.deepEqual([second.pos_x, second.pos_y, second.sort_order], [20000, 20000, 2]);
    assert.equal((await c.detail(p.id)).project.part_count, 2);

    for (const field of ['pos_x', 'pos_y']) {
      for (const bad of [-1, 20001, 1.5, '1', true, {}]) {
        expectError(await c.call('part_create', { project_id: p.id, name: 'n', [field]: bad }), 'validation_error', field);
        expectError(await c.call('part_update', { project_id: p.id, part_id: first.id, [field]: bad }), 'validation_error', field);
      }
    }
    expectError(await c.call('part_create', { project_id: p.id, name: ' ' }), 'validation_error', 'name');
    expectError(await c.call('part_create', { project_id: p.id, name: 'a'.repeat(51) }), 'validation_error', 'name');
    expectError(await c.call('part_create', { project_id: p.id, name: 'n', description: 'a'.repeat(501) }), 'validation_error', 'description');
    expectError(await c.call('part_create', { project_id: 999999, name: 'n' }), 'project_not_found', 'project_id');

    const moved = (await c.ok('part_update', { project_id: p.id, part_id: first.id, pos_x: 120, pos_y: 40 })).part;
    assert.deepEqual([moved.pos_x, moved.pos_y, moved.name], [120, 40, '같은이름']);
    assert.deepEqual((await c.ok('part_update', { project_id: p.id, part_id: first.id })).part, moved);
    const cleared = (await c.ok('part_update', { project_id: p.id, part_id: second.id, description: '' })).part;
    assert.equal(cleared.description, '');
    expectError(await c.call('part_update', { project_id: p.id, part_id: a.id, name: 'x' }), 'not_found', 'part_id');
    expectError(await c.call('part_delete', { project_id: p.id, part_id: a.id }), 'not_found', 'part_id');
  });

  test('projects.updated_at 은 실제 변경이 있을 때만 갱신', async () => {
    const p = await c.makeProject('갱신시각');
    const x = await c.makePart(p, 'x');
    const y = await c.makePart(p, 'y');
    const team = await c.makeTeam('시각팀');
    const { edge } = await c.ok('edge_create', { project_id: p.id, from_part_id: x.id, to_part_id: y.id });
    await c.ok('part_team_add', { project_id: p.id, part_id: x.id, team_id: team.id });
    const reset = () => c.withDb((db) => db.prepare('UPDATE projects SET updated_at = ? WHERE id = ?').run(OLD_TIME, p.id));
    const updatedAt = () => c.withDb((db) => db.prepare('SELECT updated_at FROM projects WHERE id = ?').get(p.id).updated_at);

    const noops = [
      ['edge_create', { from_part_id: x.id, to_part_id: y.id }],
      ['part_team_add', { part_id: x.id, team_id: team.id }],
      ['part_team_remove', { part_id: y.id, team_id: team.id }],
      ['part_update', { part_id: x.id }],
    ];
    for (const [action, body] of noops) {
      reset();
      await c.ok(action, { project_id: p.id, ...body });
      assert.equal(updatedAt(), OLD_TIME, `${action}: 변경이 없는데 갱신됨`);
    }
    const writes = [
      ['part_update', { part_id: x.id, pos_x: 5 }],
      ['edge_delete', { edge_id: edge.id }],
      ['edge_create', { from_part_id: x.id, to_part_id: y.id }],
      ['part_team_status', { part_id: x.id, team_id: team.id, status: 'done' }],
      ['part_team_move', { from_part_id: x.id, to_part_id: y.id, team_id: team.id }],
      ['part_team_remove', { part_id: y.id, team_id: team.id }],
      ['part_team_add', { part_id: y.id, team_id: team.id }],
      ['part_create', { name: 'z' }],
      ['part_delete', { part_id: y.id }],
    ];
    for (const [action, body] of writes) {
      reset();
      await c.ok(action, { project_id: p.id, ...body });
      assert.notEqual(updatedAt(), OLD_TIME, `${action}: updated_at 미갱신`);
    }
  });

  test('part_delete 는 연결·배정을, project_delete 는 하위 전체를 정리', async () => {
    const p = await c.makeProject('정리');
    const x = await c.makePart(p, 'x');
    const y = await c.makePart(p, 'y');
    const z = await c.makePart(p, 'z');
    const team = await c.makeTeam('정리팀');
    for (const [from, to] of [[x, y], [y, z], [x, z]]) {
      await c.ok('edge_create', { project_id: p.id, from_part_id: from.id, to_part_id: to.id });
    }
    for (const part of [x, y]) await c.ok('part_team_add', { project_id: p.id, part_id: part.id, team_id: team.id });

    await c.ok('part_delete', { project_id: p.id, part_id: y.id });
    let result = await c.detail(p.id);
    assert.deepEqual(result.parts.map((part) => part.id), [x.id, z.id]);
    assert.deepEqual(result.edges.map((e) => [e.from_part_id, e.to_part_id]), [[x.id, z.id]]);
    assert.deepEqual(result.part_teams.map((pt) => pt.part_id), [x.id]);
    assert.equal(c.count('SELECT COUNT(*) AS c FROM part_teams WHERE part_id = ?', y.id), 0);

    await c.ok('project_delete', { project_id: p.id });
    expectError(await c.rawDetail(p.id), 'project_not_found');
    for (const table of ['parts', 'part_edges']) {
      assert.equal(c.count(`SELECT COUNT(*) AS c FROM ${table} WHERE project_id = ?`, p.id), 0, table);
    }
    assert.equal(c.count('SELECT COUNT(*) AS c FROM part_teams WHERE part_id IN (?, ?)', x.id, z.id), 0);
    assert.deepEqual(c.withDb((db) => db.prepare('PRAGMA foreign_key_check').all()), []);
  });
});

describe('파트↔팀 N:M 배치와 전구 상태', () => {
  let c;
  let project;
  let p1;
  let p2;
  let p3;
  let leader;
  let otherLeader;
  let editor;
  let member;
  let teamA;
  let teamB;
  useServer(async (ctx) => {
    c = ctx;
    leader = await c.makeSession('팀장A', c.own);
    otherLeader = await c.makeSession('팀장B', c.other);
    editor = await c.makeSession('편집자', c.own, ['can_project_create', 'can_project_edit', 'can_project_delete', 'can_team_edit']);
    member = await c.makeSession('팀원', c.own);
    teamA = await c.makeTeam('A팀', c.own, leader);
    teamB = await c.makeTeam('B팀', c.other, otherLeader);
    await c.ok('team_member_add', { team_id: teamA.id, user_id: member.user.id });
    project = await c.makeProject('배치');
    p1 = await c.makePart(project, 'p1');
    p2 = await c.makePart(project, 'p2');
    p3 = await c.makePart(project, 'p3');
  });

  const body = (part, team, extra = {}) => ({ project_id: project.id, part_id: part.id, team_id: team.id, ...extra });
  const move = (from, to, team, who = editor) =>
    c.call('part_team_move', { project_id: project.id, from_part_id: from.id, to_part_id: to.id, team_id: team.id }, who);
  const rows = async () => (await c.detail(project.id)).part_teams;
  const row = async (part, team) => (await rows()).find((r) => r.part_id === part.id && r.team_id === team.id);

  test('복수 팀·복수 파트 등록, 중복 added:false, 참조 404', async () => {
    const first = await c.ok('part_team_add', body(p1, teamA), editor);
    assert.equal(first.added, true);
    expectShape(first.part_team, 'PartTeam');
    assert.equal(first.part_team.status, 'not_started');
    assert.equal(first.part_team.updated_by, editor.user.id);
    assert.equal((await c.ok('part_team_add', body(p1, teamB), editor)).added, true);
    assert.equal((await c.ok('part_team_add', body(p2, teamA), editor)).added, true);
    const again = await c.ok('part_team_add', body(p1, teamA));
    assert.equal(again.added, false);
    assert.deepEqual(again.part_team, first.part_team, '중복 등록은 기존 행 유지');
    assert.deepEqual((await rows()).map((r) => [r.part_id, r.team_id]), [[p1.id, teamA.id], [p1.id, teamB.id], [p2.id, teamA.id]]);
    for (const action of ['part_team_add', 'part_team_remove']) {
      expectError(await c.call(action, body(p1, { id: 999999 })), 'not_found', 'team_id');
      expectError(await c.call(action, body({ id: 999999 }, teamA)), 'not_found', 'part_id');
      expectError(await c.call(action, body(p1, { id: '1' })), 'validation_error', 'team_id');
    }
    const { teams } = await c.detail(project.id);
    const briefA = teams.find((t) => t.id === teamA.id);
    assert.deepEqual([briefA.leader_user_id, briefA.leader_name], [leader.user.id, '팀장A']);
  });

  test('전구: 해당 팀 팀장·관리자는 4종 변경 200', async () => {
    for (const who of [leader, c.admin]) {
      for (const status of PART_STATUSES) {
        const { part_team: result } = await c.ok('part_team_status', body(p1, teamA, { status }), who);
        assert.equal(result.status, status);
        assert.equal(result.updated_by, who.user?.id ?? c.admin.user.id);
        assert.match(result.updated_at, TIME_RE);
      }
    }
    assert.equal((await c.ok('part_team_status', body(p1, teamA, { status: 'done' }), leader)).part_team.status, 'done');
    assert.equal((await row(p2, teamA)).status, 'not_started', '상태는 파트별로 독립');
  });

  test('전구: 비팀장(편집 권한자·팀원·타 팀 팀장)은 403, 데이터 불변', async () => {
    const before = await rows();
    for (const who of [editor, member, otherLeader]) {
      expectError(await c.call('part_team_status', body(p1, teamA, { status: 'paused' }), who), 'forbidden');
    }
    expectError(await c.call('part_team_status', body(p1, teamB, { status: 'paused' }), leader), 'forbidden');
    assert.deepEqual(await rows(), before);
  });

  test('전구: 잘못된 status 400, 배정 없음 404, 팀장 교체는 즉시 반영', async () => {
    for (const status of ['', 'DONE', 'finished', 1, null, undefined, ['done']]) {
      expectError(await c.call('part_team_status', body(p1, teamA, { status }), leader), 'validation_error', 'status');
    }
    expectError(await c.call('part_team_status', body(p3, teamA, { status: 'done' }), leader), 'not_found', 'team_id');
    expectError(await c.call('part_team_status', body(p3, teamA, { status: 'done' }), editor), 'not_found', 'team_id');
    expectError(await c.call('part_team_status', body({ id: 999999 }, teamA, { status: 'done' }), leader), 'not_found', 'part_id');
    await c.ok('team_update', { team_id: teamA.id, leader_user_id: member.user.id });
    expectError(await c.call('part_team_status', body(p1, teamA, { status: 'paused' }), leader), 'forbidden');
    await c.ok('part_team_status', body(p1, teamA, { status: 'paused' }), member);
    await c.ok('team_update', { team_id: teamA.id, leader_user_id: leader.user.id });
  });

  test('이동(대상에 없음): 상태·변경자·시각 보존, merged:false', async () => {
    await c.ok('part_team_status', body(p1, teamA, { status: 'paused' }), leader);
    c.withDb((db) =>
      db.prepare('UPDATE part_teams SET updated_at = ?, created_at = ? WHERE part_id = ? AND team_id = ?').run(OLD_TIME, OLD_TIME, p1.id, teamA.id),
    );
    const source = await row(p1, teamA);
    const res = expectOk(await move(p1, p3, teamA));
    assert.equal(res.merged, false);
    assert.deepEqual(res.part_team, { ...source, part_id: p3.id });
    assert.equal(await row(p1, teamA), undefined);
  });

  test('이동(대상에 있음): 대상 행 유지, 원본만 제거, merged:true', async () => {
    await c.ok('part_team_status', body(p2, teamA, { status: 'done' }), leader);
    const target = await row(p2, teamA);
    const res = expectOk(await move(p3, p2, teamA));
    assert.equal(res.merged, true);
    assert.deepEqual(res.part_team, target);
    assert.equal(await row(p3, teamA), undefined);
    assert.equal((await rows()).filter((r) => r.team_id === teamA.id).length, 1);
  });

  test('이동 오류: 같은 파트 400, 원본 없음·참조 404', async () => {
    expectError(await move(p2, p2, teamA), 'validation_error', 'to_part_id');
    expectError(await move(p3, p1, teamA), 'not_found', 'team_id');
    expectError(await move({ id: 999999 }, p1, teamA), 'not_found', 'from_part_id');
    expectError(await move(p2, { id: 999999 }, teamA), 'not_found', 'to_part_id');
    expectError(await move(p2, p1, { id: 999999 }), 'not_found', 'team_id');
  });

  test('해제: removed true 후 false', async () => {
    assert.equal((await c.ok('part_team_remove', body(p2, teamA), editor)).removed, true);
    assert.equal((await c.ok('part_team_remove', body(p2, teamA), editor)).removed, false);
    assert.equal(await row(p2, teamA), undefined);
  });

  test('팀 삭제는 배정을 정리하고, 사용자 삭제는 created_by·updated_by 를 NULL 처리', async () => {
    const mine = (await c.ok('project_create', { department_id: c.own.id, name: '탈퇴자작성' }, editor)).project;
    const part = await c.makePart(mine, '남는파트');
    const doomed = await c.makeTeam('없어질팀');
    await c.ok('part_team_add', { project_id: mine.id, part_id: part.id, team_id: teamA.id }, editor);
    await c.ok('part_team_add', { project_id: mine.id, part_id: part.id, team_id: doomed.id }, editor);
    await c.ok('team_delete', { team_id: doomed.id });
    assert.deepEqual((await c.detail(mine.id)).part_teams.map((r) => r.team_id), [teamA.id]);
    assert.equal(c.count('SELECT COUNT(*) AS c FROM part_teams WHERE team_id = ?', doomed.id), 0);

    c.withDb((db) => db.prepare('UPDATE part_teams SET updated_at = ? WHERE part_id = ?').run(OLD_TIME, part.id));
    await c.ok('user_delete', { user_id: editor.user.id });
    const result = await c.detail(mine.id);
    assert.equal(result.project.created_by, null);
    assert.equal(result.part_teams[0].updated_by, null);
    assert.equal(result.part_teams[0].updated_at, OLD_TIME, 'updated_at 은 바꾸지 않는다');

    await c.ok('user_delete', { user_id: leader.user.id });
    const brief = (await c.detail(mine.id)).teams.find((t) => t.id === teamA.id);
    assert.deepEqual([brief.leader_user_id, brief.leader_name], [null, null]);
    assert.deepEqual(c.withDb((db) => db.prepare('PRAGMA foreign_key_check').all()), []);
  });
});

describe('부서 삭제 보호', () => {
  let c;
  useServer(async (ctx) => {
    c = ctx;
  });

  test('프로젝트만 남은 부서는 409 + details 3키, 프로젝트 삭제 후 200', async () => {
    const dept = (await c.ok('department_create', { name: '프로젝트만' })).department;
    const project = await c.makeProject('남음', dept, { is_secret: true });
    const error = expectError(await c.call('department_delete', { department_id: dept.id }), 'department_not_empty');
    assert.deepEqual(error.details, { user_count: 0, team_count: 0, project_count: 1 });
    await c.ok('project_delete', { project_id: project.id });
    await c.ok('department_delete', { department_id: dept.id });
  });
});

describe('1차 DB 무손실 확장', () => {
  let s;
  before(async () => {
    s = await startServer({
      prepareDb(dbPath) {
        const db = new DatabaseSync(dbPath);
        try {
          db.exec(SCHEMA_V1_SQL);
          db.prepare("INSERT INTO departments (id, name, sort_order, created_at, updated_at) VALUES (7, '기존부서', 3, ?, ?)").run(OLD_TIME, OLD_TIME);
          db.prepare(
            `INSERT INTO users (id, name, department_id, pin_hash, is_admin, can_project_create, can_project_edit,
               can_project_delete, can_team_create, can_team_edit, can_team_delete, created_at, updated_at)
             VALUES (11, '기존관리자', 7, ?, 1, 1, 1, 1, 1, 1, 1, ?, ?)`,
          ).run(VECTOR.expected, OLD_TIME, OLD_TIME);
          db.prepare("INSERT INTO teams (id, department_id, name, leader_user_id, sort_order, created_at, updated_at) VALUES (5, 7, '기존팀', 11, 1, ?, ?)").run(OLD_TIME, OLD_TIME);
          db.prepare('INSERT INTO team_members (team_id, user_id, created_at) VALUES (5, 11, ?)').run(OLD_TIME);
        } finally {
          db.close();
        }
      },
    });
  });
  after(async () => {
    await s?.stop();
  });

  test('기존 데이터 유지(시드 미실행) + 신규 4테이블 생성 + 신규 API 동작', async () => {
    const users = expectOk(await s.request('login_users'));
    assert.deepEqual(users.users.map((u) => u.name), ['기존관리자']);
    assert.deepEqual(users.departments.map((d) => d.name), ['기존부서']);
    const { cookie } = await s.login(11, VECTOR.pin);
    const board = expectOk(await s.request('board', { cookie }));
    assert.deepEqual(board.teams[0].member_ids, [11]);
    assert.equal(board.teams[0].updated_at, OLD_TIME);

    const db = new DatabaseSync(s.dbPath);
    try {
      const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name);
      for (const name of ['projects', 'parts', 'part_edges', 'part_teams']) assert.ok(tables.includes(name), name);
    } finally {
      db.close();
    }
    const { project } = expectOk(await s.request('project_create', { body: { department_id: 7, name: '첫 프로젝트' }, cookie }));
    const { part } = expectOk(await s.request('part_create', { body: { project_id: project.id, name: 'p' }, cookie }));
    expectOk(await s.request('part_team_add', { body: { project_id: project.id, part_id: part.id, team_id: 5 }, cookie }));
    await s.restart();
    const result = expectOk(await s.request(`project_detail&project_id=${project.id}`, { cookie }));
    assert.equal(result.part_teams.length, 1);
    assert.equal(result.teams[0].leader_name, '기존관리자');
  });
});
