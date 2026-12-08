// 개선 요청·오류 신고 API 통합 테스트 (01_PLAN DoD 2, 02_TASKS 5장 5).
// Gemini 는 프로세스 안 모의 fetch, 웹훅은 127.0.0.1 모의 서버만 사용한다.

import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { ACTIONS, ERRORS, FEEDBACK_STATUSES, SHAPES, TIME_RE } from './helpers/contract.mjs';
import { SCHEMA_V1_SQL } from './helpers/schema-v1.mjs';
import { ROOT, startServer } from './helpers/server.mjs';

function expectOk(res) {
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.ok, true, res.text);
  return res.json;
}

function expectError(res, code, field) {
  assert.equal(res.status, ERRORS[code][0], res.text);
  assert.equal(res.json?.error?.code, code, res.text);
  assert.equal(res.json.error.field, field, res.text);
}

async function setup(options) {
  const s = await startServer(options);
  const admin = await s.loginAdmin();
  const call = (action, body, cookie = admin.cookie) => s.request(action, { body, cookie });
  const makeSession = async (name, extra = {}) => {
    const { user } = expectOk(
      await call('user_create', { name, department_id: admin.user.department_id, pin: '1234', ...extra }),
    );
    return { user, cookie: (await s.login(user.id, '1234')).cookie };
  };
  const create = async (body, cookie) => expectOk(await call('feedback_create', body, cookie)).feedback;
  const setStatus = async (id, status, extra = {}) =>
    expectOk(await call('feedback_update_status', { feedback_id: id, status, ...extra })).feedback;
  const list = async (cookie = admin.cookie) => expectOk(await s.request('feedbacks', { cookie })).feedbacks;
  const count = async (cookie = admin.cookie) => expectOk(await s.request('me', { cookie })).needsReviewCount;
  return { s, admin, call, makeSession, create, setStatus, list, count };
}

describe('등록·목록', () => {
  let c;
  let member;
  before(async () => {
    c = await setup();
    member = await c.makeSession('작성자');
  });
  after(async () => {
    await c?.s.stop();
  });

  test('미인증 401', async () => {
    for (const [action, body] of [
      ['feedbacks', undefined],
      ['feedback_create', { content: 'x' }],
      ['feedback_delete', { feedback_id: 1 }],
      ['feedback_update_status', { feedback_id: 1, status: 'open' }],
    ]) {
      expectError(await c.s.request(action, { body }), 'unauthorized', undefined);
    }
  });

  test('응답 형태·키 순서·기본값, 제목·내용 trim, 작성자 기록', async () => {
    const item = await c.create({ title: '  제목  ', content: '\n 내용 \n' }, member.cookie);
    assert.deepEqual(Object.keys(item), SHAPES.Feedback);
    assert.deepEqual(
      [item.title, item.content, item.status, item.ai_note, item.commit_sha, item.created_by, item.created_by_name],
      ['제목', '내용', 'open', '', '', member.user.id, '작성자'],
    );
    assert.match(item.created_at, TIME_RE);
    assert.equal(item.updated_at, item.created_at);
  });

  test('제목 생략·null·공백은 빈 제목 (Gemini 키 없음)', async () => {
    for (const body of [{ content: 'a' }, { title: null, content: 'a' }, { title: '   ', content: 'a' }]) {
      assert.equal((await c.create(body)).title, '');
    }
  });

  test('길이 경계(코드포인트)와 타입 오류', async () => {
    assert.equal([...(await c.create({ title: '😀'.repeat(100), content: 'a' })).title].length, 100);
    assert.equal([...(await c.create({ content: '😀'.repeat(5000) })).content].length, 5000);
    assert.equal((await c.create({ content: 'a' })).content, 'a');
    const before = (await c.list()).length;
    for (const content of [undefined, null, '', '   \n ', 'a'.repeat(5001), 1, ['a']]) {
      expectError(await c.call('feedback_create', { content }), 'validation_error', 'content');
    }
    for (const title of ['a'.repeat(101), 1, [], {}, true]) {
      expectError(await c.call('feedback_create', { title, content: 'a' }), 'validation_error', 'title');
    }
    assert.equal((await c.list()).length, before, '검증 실패는 저장되지 않는다');
  });

  test('목록은 id DESC, 일반 사용자도 전체 조회', async () => {
    const ids = (await c.list(member.cookie)).map((f) => f.id);
    assert.ok(ids.length >= 3);
    assert.deepEqual(ids, [...ids].sort((a, b) => b - a));
    assert.deepEqual(ids, (await c.list()).map((f) => f.id));
  });
});

describe('삭제 권한', () => {
  let c;
  let owner;
  let other;
  before(async () => {
    c = await setup();
    owner = await c.makeSession('본인');
    other = await c.makeSession('타인', {
      can_project_create: true, can_project_edit: true, can_project_delete: true,
      can_team_create: true, can_team_edit: true, can_team_delete: true,
    });
  });
  after(async () => {
    await c?.s.stop();
  });

  const exists = async (id) => (await c.list()).some((f) => f.id === id);

  for (const status of FEEDBACK_STATUSES) {
    const locked = status === 'in_progress' || status === 'done';
    test(`${status}: 타인 403, 본인 ${locked ? '403' : '성공'}, 관리자 성공`, async () => {
      const mine = await c.create({ content: status }, owner.cookie);
      await c.setStatus(mine.id, status);
      expectError(await c.call('feedback_delete', { feedback_id: mine.id }, other.cookie), 'forbidden', undefined);
      const res = await c.call('feedback_delete', { feedback_id: mine.id }, owner.cookie);
      if (locked) {
        expectError(res, 'forbidden', undefined);
        assert.ok(await exists(mine.id));
        assert.deepEqual(expectOk(await c.call('feedback_delete', { feedback_id: mine.id })), { ok: true });
      } else {
        assert.deepEqual(expectOk(res), { ok: true });
      }
      assert.ok(!(await exists(mine.id)));
    });
  }

  test('없는 id 는 권한보다 not_found 가 먼저, 잘못된 id 는 validation_error', async () => {
    expectError(await c.call('feedback_delete', { feedback_id: 999999 }, other.cookie), 'not_found', 'feedback_id');
    for (const feedback_id of [undefined, null, 0, -1, 1.5, '1']) {
      expectError(await c.call('feedback_delete', { feedback_id }), 'validation_error', 'feedback_id');
    }
  });
});

describe('상태 변경·needsReviewCount·사용자 삭제', () => {
  let c;
  let member;
  before(async () => {
    c = await setup();
    member = await c.makeSession('일반');
  });
  after(async () => {
    await c?.s.stop();
  });

  test('비관리자는 본인 글이어도 403', async () => {
    const mine = await c.create({ content: 'a' }, member.cookie);
    expectError(
      await c.call('feedback_update_status', { feedback_id: mine.id, status: 'done' }, member.cookie),
      'forbidden',
      undefined,
    );
    assert.equal((await c.list())[0].status, 'open');
  });

  test('검증 오류 field, 없는 id', async () => {
    const { id } = await c.create({ content: 'a' });
    const bad = async (body, field) =>
      expectError(await c.call('feedback_update_status', { feedback_id: id, status: 'open', ...body }), 'validation_error', field);
    for (const status of [undefined, null, '', 'OPEN', 'closed', 1]) await bad({ status }, 'status');
    for (const commit_sha of ['abc123', 'a'.repeat(41), 'ABCDEF1', 'zzzzzzz', 'abcdef1\n', 1]) await bad({ commit_sha }, 'commit_sha');
    for (const ai_note of ['a'.repeat(5001), 1, []]) await bad({ ai_note }, 'ai_note');
    for (const title of ['a'.repeat(101), 1]) await bad({ title }, 'title');
    expectError(await c.call('feedback_update_status', { feedback_id: 999999, status: 'done' }), 'not_found', 'feedback_id');
    expectError(await c.call('feedback_update_status', { status: 'done' }), 'validation_error', 'feedback_id');
  });

  test('생략·null 필드는 기존 값 유지, 빈 문자열은 지움, updated_at 갱신', async () => {
    const { id } = await c.create({ title: '원제목', content: '내용' });
    const first = await c.setStatus(id, 'needs_review', { ai_note: '  메모  ', commit_sha: 'abcdef1', title: ' 새제목 ' });
    assert.deepEqual([first.title, first.ai_note, first.commit_sha], ['새제목', '  메모  ', 'abcdef1']);
    const db = new DatabaseSync(c.s.dbPath);
    try {
      db.prepare("UPDATE feedbacks SET updated_at = '2000-01-01T00:00:00Z' WHERE id = ?").run(id);
    } finally {
      db.close();
    }
    for (const extra of [{}, { ai_note: null, commit_sha: null, title: null }]) {
      const kept = await c.setStatus(id, 'rejected', extra);
      assert.deepEqual([kept.title, kept.ai_note, kept.commit_sha, kept.content], ['새제목', '  메모  ', 'abcdef1', '내용']);
      assert.notEqual(kept.updated_at, '2000-01-01T00:00:00Z');
    }
    const cleared = await c.setStatus(id, 'done', { ai_note: '', commit_sha: '', title: '' });
    assert.deepEqual([cleared.title, cleared.ai_note, cleared.commit_sha], ['', '', '']);
    assert.equal((await c.setStatus(id, 'done', { commit_sha: 'a'.repeat(40) })).commit_sha.length, 40);
  });

  test('needsReviewCount: 관리자는 정확한 건수, 비관리자는 0', async () => {
    for (const item of await c.list()) await c.setStatus(item.id, 'done');
    assert.equal(await c.count(), 0);
    const a = await c.create({ content: 'a' }, member.cookie);
    const b = await c.create({ content: 'b' });
    await c.setStatus(a.id, 'needs_review');
    await c.setStatus(b.id, 'needs_review');
    assert.equal(await c.count(), 2);
    assert.equal(await c.count(member.cookie), 0);
    const second = await c.makeSession('둘째관리자', { is_admin: true });
    assert.equal(await c.count(second.cookie), 2);
    await c.setStatus(a.id, 'rejected');
    assert.equal(await c.count(), 1);
    expectOk(await c.call('feedback_delete', { feedback_id: b.id }));
    assert.equal(await c.count(), 0);
  });

  test('사용자 삭제: created_by=null, 이름 유지, 다른 사용자가 이어받지 않는다', async () => {
    const leaving = await c.makeSession('퇴사자');
    const item = await c.create({ content: 'a' }, leaving.cookie);
    expectOk(await c.call('user_delete', { user_id: leaving.user.id }));
    const stored = (await c.list()).find((f) => f.id === item.id);
    assert.equal(stored.created_by, null);
    assert.equal(stored.created_by_name, '퇴사자');
    const next = await c.makeSession('퇴사자');
    expectError(await c.call('feedback_delete', { feedback_id: item.id }, next.cookie), 'forbidden', undefined);
    expectOk(await c.call('feedback_delete', { feedback_id: item.id }));
  });
});

describe('기존 DB 업그레이드', () => {
  test('1차 DB 로 기동해도 데이터 손실 없이 feedbacks 가 추가된다', async () => {
    const c = await setup({
      prepareDb(dbPath) {
        const db = new DatabaseSync(dbPath);
        db.exec(SCHEMA_V1_SQL);
        db.close();
      },
    });
    try {
      assert.deepEqual(await c.list(), []);
      await c.create({ content: 'a' });
      await c.s.restart();
      assert.equal((await c.list()).length, 1);
    } finally {
      await c.s.stop();
    }
  });
});

describe('Gemini 제목 생성 (모의 fetch)', () => {
  let c;
  before(async () => {
    const mock = pathToFileURL(path.join(ROOT, 'tests', 'helpers', 'mock-gemini.mjs')).href;
    c = await setup({
      env: { GEMINI_API_KEY: 'test-key', NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --import=${mock}`.trim() },
    });
  });
  after(async () => {
    await c?.s.stop();
  });

  const calls = () => c.s.stderr().split('\n').filter((line) => line.startsWith('[mock-gemini]'));

  test('빈 제목이면 첫 줄에서 따옴표를 제거해 저장, gemini-3.5-flash·키 헤더·타임아웃', async () => {
    assert.equal((await c.create({ content: '로그인이 안 됩니다' })).title, '로그인 오류 수정');
    const call = JSON.parse(calls().at(-1).slice('[mock-gemini] '.length));
    assert.match(call.url, /models\/gemini-3\.5-flash:generateContent$/);
    assert.equal(call.key, 'test-key');
    assert.equal(call.hasSignal, true);
  });

  test('제목이 있거나 입력 검증에 실패하면 호출하지 않는다', async () => {
    const before = calls().length;
    assert.equal((await c.create({ title: '직접', content: 'a' })).title, '직접');
    expectError(await c.call('feedback_create', { content: '' }), 'validation_error', 'content');
    assert.equal(calls().length, before);
  });

  test('100 코드포인트로 자른다', async () => {
    assert.equal((await c.create({ content: 'MODE_LONG' })).title, '가'.repeat(100));
  });

  for (const mode of ['MODE_HTTP_ERROR', 'MODE_THROW', 'MODE_BAD_JSON', 'MODE_NO_TEXT']) {
    test(`${mode}: 빈 제목으로 등록 성공`, async () => {
      assert.equal((await c.create({ content: mode })).title, '');
    });
  }

  test('제목 생성 대기 중 작성자가 삭제돼도 500 없이 created_by=null', async () => {
    const leaving = await c.makeSession('대기중삭제');
    const before = calls().length;
    const pending = c.call('feedback_create', { content: 'MODE_SLOW' }, leaving.cookie);
    while (calls().length === before) await new Promise((resolve) => setTimeout(resolve, 20));
    expectOk(await c.call('user_delete', { user_id: leaving.user.id }));
    const { feedback } = expectOk(await pending);
    assert.equal(feedback.created_by, null);
    assert.equal(feedback.created_by_name, '대기중삭제');
  });
});

/** 요청을 기록하는 127.0.0.1 모의 웹훅 서버 */
async function mockWebhook({ delayMs = 0 } = {}) {
  const requests = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      requests.push({ method: req.method, url: req.url, headers: req.headers, body });
      setTimeout(() => res.writeHead(202).end('{}'), delayMs).unref();
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const close = () =>
    new Promise((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve());
    });
  return { url: `http://127.0.0.1:${server.address().port}/trigger`, requests, close };
}

const settle = (ms = 300) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(check, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    assert.ok(Date.now() < deadline, '대기 시간 초과');
    await settle(20);
  }
}

describe('X-Webhook-Token 인증', () => {
  const TOKEN = 'qa-shared-token-0123456789';
  const ALLOWED = ['feedbacks', 'feedback_update_status'];
  const header = (value = TOKEN) => ({ 'X-Webhook-Token': value });
  let c;
  let member;
  let item;
  before(async () => {
    c = await setup({ env: { AUTO_IMPROVE_WEBHOOK_TOKEN: TOKEN } });
    member = await c.makeSession('토큰일반');
    item = await c.create({ title: '원제목', content: '토큰 대상' }, member.cookie);
  });
  after(async () => {
    await c?.s.stop();
  });

  const listBy = (headers, cookie) => c.s.request('feedbacks', { headers, cookie });
  const updateBy = (headers, cookie, body = {}) =>
    c.s.request('feedback_update_status', { headers, cookie, body: { feedback_id: item.id, status: 'rejected', ...body } });
  const current = async () => (await c.list()).find((f) => f.id === item.id);

  test('일치: 세션 없이 목록 조회·상태 갱신 200, 세션 쿠키 발급 없음', async () => {
    const res = await listBy(header());
    assert.deepEqual(expectOk(res).feedbacks, await c.list());
    assert.deepEqual(res.headers.getSetCookie(), []);
    const updated = await updateBy(header(), undefined, {
      status: 'done', ai_note: '메모', commit_sha: 'abcdef1', title: '새제목',
    });
    const { feedback } = expectOk(updated);
    assert.deepEqual(updated.headers.getSetCookie(), []);
    assert.deepEqual(Object.keys(feedback), SHAPES.Feedback);
    assert.deepEqual(
      [feedback.status, feedback.ai_note, feedback.commit_sha, feedback.title, feedback.created_by],
      ['done', '메모', 'abcdef1', '새제목', member.user.id],
    );
    assert.deepEqual(await current(), feedback);
  });

  test('일치: 헤더 이름 대소문자 무관, 위조 쿠키가 있어도 200', async () => {
    expectOk(await listBy({ 'x-webhook-token': TOKEN }));
    expectOk(await listBy({ 'X-WEBHOOK-TOKEN': TOKEN }));
    expectOk(await listBy(header(), `taskstatus_session=${'f'.repeat(64)}`));
  });

  test('일치해도 메서드·필드 검증·not_found 는 그대로', async () => {
    expectError(await c.s.request('feedbacks', { headers: header(), body: {} }), 'method_not_allowed', undefined);
    expectError(await c.s.request('feedback_update_status', { headers: header() }), 'method_not_allowed', undefined);
    expectError(await updateBy(header(), undefined, { status: 'bad' }), 'validation_error', 'status');
    expectError(await updateBy(header(), undefined, { feedback_id: 999999 }), 'not_found', 'feedback_id');
  });

  test('불일치·빈 값·부분 값·헤더 없음·다른 위치의 토큰은 401, 변경 없음', async () => {
    const before = await current();
    const cases = [
      {}, header(''), header('wrong'), header(TOKEN.slice(0, -1)), header(`${TOKEN}x`), header(TOKEN.toUpperCase()),
      header(`${TOKEN}, ${TOKEN}`), header(`Bearer ${TOKEN}`), { Authorization: `Bearer ${TOKEN}` },
      { 'X-Webhook-Tokens': TOKEN }, { Cookie: `X-Webhook-Token=${TOKEN}` },
    ];
    for (const headers of cases) {
      expectError(await listBy(headers), 'unauthorized', undefined);
      expectError(await updateBy(headers), 'unauthorized', undefined);
    }
    expectError(await c.s.request(`feedbacks&token=${TOKEN}&X-Webhook-Token=${TOKEN}`), 'unauthorized', undefined);
    expectError(await updateBy({}, undefined, { token: TOKEN, 'X-Webhook-Token': TOKEN }), 'unauthorized', undefined);
    assert.deepEqual(await current(), before);
  });

  test('일치해도 허용 2개 외 모든 로그인 action 은 401, 데이터 불변', async () => {
    const others = Object.entries(ACTIONS).filter(([name, [, perm]]) => perm !== 'public' && !ALLOWED.includes(name));
    for (const name of ['me', 'admin_users', 'feedback_create', 'feedback_delete']) {
      assert.ok(others.some(([other]) => other === name), name);
    }
    const before = await c.list();
    for (const [name, [method]] of others) {
      const body =
        method === 'POST'
          ? { feedback_id: item.id, user_id: member.user.id, content: 'x', name: 'x', pin: '1234' }
          : undefined;
      const res = await c.s.request(name, { headers: header(), body });
      assert.equal(res.status, 401, `${name}: ${res.text}`);
      assert.equal(res.json.error.code, 'unauthorized', name);
    }
    assert.deepEqual(await c.list(), before);
    assert.ok(await c.s.userIdByName('토큰일반'), '사용자 유지');
  });

  test('일치해도 허용 밖 action 의 세션 권한은 넓어지지 않는다', async () => {
    expectError(await c.s.request('admin_users', { headers: header(), cookie: member.cookie }), 'forbidden', undefined);
    const adminItem = await c.create({ content: '관리자 글' });
    expectError(
      await c.s.request('feedback_delete', { headers: header(), cookie: member.cookie, body: { feedback_id: adminItem.id } }),
      'forbidden',
      undefined,
    );
    assert.equal(expectOk(await c.s.request('me', { headers: header(), cookie: member.cookie })).user.id, member.user.id);
  });

  test('불일치면 세션으로 폴백: 관리자 200, 일반 사용자는 목록 200·상태 갱신 403', async () => {
    expectOk(await listBy(header('wrong'), c.admin.cookie));
    expectOk(await updateBy(header('wrong'), c.admin.cookie));
    expectOk(await listBy(header('wrong'), member.cookie));
    const before = await current();
    for (const headers of [header('wrong'), header(''), {}]) {
      expectError(await updateBy(headers, member.cookie, { status: 'done' }), 'forbidden', undefined);
    }
    assert.deepEqual(await current(), before);
  });

  test('일치 + 일반 세션: 토큰 권한이 우선', async () => {
    assert.equal(expectOk(await updateBy(header(), member.cookie, { status: 'in_progress' })).feedback.status, 'in_progress');
  });

  for (const [name, env] of [['미설정', {}], ['빈 문자열', { AUTO_IMPROVE_WEBHOOK_TOKEN: '' }]]) {
    test(`서버 토큰 ${name}: 헤더가 있든 비었든 401, 세션 인증은 정상`, async () => {
      const off = await setup({ env });
      try {
        const target = await off.create({ content: 'a' });
        for (const headers of [{}, header(''), header(), header('undefined'), header('null')]) {
          expectError(await off.s.request('feedbacks', { headers }), 'unauthorized', undefined);
          expectError(
            await off.s.request('feedback_update_status', { headers, body: { feedback_id: target.id, status: 'done' } }),
            'unauthorized',
            undefined,
          );
        }
        assert.equal((await off.list())[0].status, 'open');
        expectOk(await off.s.request('feedbacks', { headers: header(), cookie: off.admin.cookie }));
      } finally {
        await off.s.stop();
      }
    });
  }

  test('비ASCII 서버 토큰은 UTF-8 바이트로 비교 (PHP hash_equals 와 동일)', async () => {
    const secret = 'qa-토큰-값';
    const utf = await setup({ env: { AUTO_IMPROVE_WEBHOOK_TOKEN: secret } });
    try {
      expectOk(await utf.s.request('feedbacks', { headers: header(Buffer.from(secret, 'utf8').toString('latin1')) }));
      expectError(await utf.s.request('feedbacks', { headers: header('qa--') }), 'unauthorized', undefined);
    } finally {
      await utf.s.stop();
    }
  });

  test('토큰으로 open 재변경하면 재개 웹훅 발신', async () => {
    const hook = await mockWebhook();
    const w = await setup({ env: { AUTO_IMPROVE_WEBHOOK_URL: hook.url, AUTO_IMPROVE_WEBHOOK_TOKEN: TOKEN } });
    try {
      const target = await w.create({ content: 'a' });
      await waitFor(() => hook.requests.length === 1);
      expectOk(
        await w.s.request('feedback_update_status', { headers: header(), body: { feedback_id: target.id, status: 'open' } }),
      );
      await waitFor(() => hook.requests.length === 2);
      assert.deepEqual(JSON.parse(hook.requests[1].body), { event: 'feedback_reopened', feedback_id: target.id });
    } finally {
      await w.s.stop();
      await hook.close();
    }
  });
});

describe('자동 처리 웹훅', () => {
  test('등록·open 재변경 때만 POST, 토큰 헤더·본문', async () => {
    const hook = await mockWebhook();
    const c = await setup({ env: { AUTO_IMPROVE_WEBHOOK_URL: hook.url, AUTO_IMPROVE_WEBHOOK_TOKEN: 'secret-token' } });
    try {
      const item = await c.create({ content: 'a' });
      await waitFor(() => hook.requests.length === 1);
      const [first] = hook.requests;
      assert.deepEqual([first.method, first.url], ['POST', '/trigger']);
      assert.equal(first.headers['x-webhook-token'], 'secret-token');
      assert.equal(first.headers['content-type'], 'application/json');
      assert.deepEqual(JSON.parse(first.body), { event: 'feedback_created', feedback_id: item.id });

      for (const status of FEEDBACK_STATUSES.filter((s) => s !== 'open')) await c.setStatus(item.id, status);
      expectError(await c.call('feedback_update_status', { feedback_id: item.id, status: 'bad' }), 'validation_error', 'status');
      expectError(await c.call('feedback_update_status', { feedback_id: 999999, status: 'open' }), 'not_found', 'feedback_id');
      expectError(await c.call('feedback_create', { content: '' }), 'validation_error', 'content');
      await settle();
      assert.equal(hook.requests.length, 1, 'open 이 아닌 변경·실패 요청은 발신 없음');

      await c.setStatus(item.id, 'open');
      await waitFor(() => hook.requests.length === 2);
      await c.setStatus(item.id, 'open');
      await waitFor(() => hook.requests.length === 3);
      assert.deepEqual(JSON.parse(hook.requests[1].body), { event: 'feedback_reopened', feedback_id: item.id });
    } finally {
      await c.s.stop();
      await hook.close();
    }
  });

  for (const [name, env] of [
    ['URL 만 설정', (url) => ({ AUTO_IMPROVE_WEBHOOK_URL: url })],
    ['토큰만 설정', () => ({ AUTO_IMPROVE_WEBHOOK_TOKEN: 't' })],
    ['미설정', () => ({})],
  ]) {
    test(`${name}: 발신 0건`, async () => {
      const hook = await mockWebhook();
      const c = await setup({ env: env(hook.url) });
      try {
        const item = await c.create({ content: 'a' });
        await c.setStatus(item.id, 'open');
        await settle();
        assert.equal(hook.requests.length, 0);
      } finally {
        await c.s.stop();
        await hook.close();
      }
    });
  }

  const failing = {
    '응답 지연(4초)': async () => mockWebhook({ delayMs: 4000 }),
    '닫힌 포트': async () => {
      const hook = await mockWebhook();
      await hook.close();
      return { ...hook, close: async () => {} };
    },
    '잘못된 URL': async () => ({ url: 'not-a-url', close: async () => {} }),
  };
  for (const [name, make] of Object.entries(failing)) {
    test(`${name}: 등록·상태 변경은 성공하고 지연되지 않는다`, async () => {
      const hook = await make();
      const c = await setup({ env: { AUTO_IMPROVE_WEBHOOK_URL: hook.url, AUTO_IMPROVE_WEBHOOK_TOKEN: 't' } });
      try {
        let started = Date.now();
        const item = await c.create({ content: 'a' });
        assert.ok(Date.now() - started < 1200, `등록 ${Date.now() - started}ms`);
        started = Date.now();
        await c.setStatus(item.id, 'open');
        assert.ok(Date.now() - started < 1200, `상태 변경 ${Date.now() - started}ms`);
        await waitFor(() => c.s.stderr().includes('webhook failed'), 5000);
        assert.equal((await c.list()).length, 1, '실패 후에도 서버 정상');
      } finally {
        await c.s.stop();
        await hook.close();
      }
    });
  }
});
