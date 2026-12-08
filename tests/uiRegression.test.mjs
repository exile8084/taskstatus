// QA 결함 F-1(가려진 파트 카드의 팀 드롭)·F-2(수정 저장 시 비밀 해제) 회귀 테스트.
// DOM 테스트 도구가 없으므로 실제 소스를 typescript 로 변환해 실행한다. 화면 사각형과 React 훅은 모의값이다.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, test } from 'node:test';
import { pointerWithin, rectIntersection } from '@dnd-kit/core';
import { ROOT } from './helpers/server.mjs';

const ts = createRequire(import.meta.url)('typescript');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/\r\n/g, '\n');
const transpile = (code) =>
  ts.transpileModule(code, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;

// ---------------------------------------------------------------------------
// F-1
// ---------------------------------------------------------------------------
function loadCollisionDetection() {
  const source = read('src/components/ProjectView.tsx');
  const start = source.indexOf('const clipToCanvas');
  const end = source.indexOf('const pickDetail');
  assert.ok(start >= 0 && end > start, 'ProjectView.tsx 에서 충돌 판정 구간을 찾지 못함');
  const code = transpile(source.slice(start, end));
  return new Function('pointerWithin', 'rectIntersection', `${code}\nreturn collisionDetection;`)(pointerWithin, rectIntersection);
}

const rect = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height });

/** 모바일 배치: 캔버스 보이는 영역 y=200~600(테두리 1px), 그 아래 팀 풀과 해제 영역 */
function scene(cards, { zoom = 1, scrollY = 0 } = {}) {
  const viewport = {
    clientTop: 1,
    clientLeft: 1,
    clientWidth: 349,
    clientHeight: 398,
    getBoundingClientRect: () => rect(12, 200, 351, 400),
  };
  const inside = { current: { closest: (selector) => (selector === '[data-flow-viewport]' ? viewport : null) } };
  const outside = { current: { closest: () => null } };
  const containers = [];
  const rects = new Map();
  for (const [id, x, y] of cards) {
    containers.push({ id, node: inside, data: { current: {} } });
    rects.set(id, rect(13 + x * zoom, 201 + (y - scrollY) * zoom, 240 * zoom, 120 * zoom));
  }
  containers.push({ id: 'unassign-zone', node: outside, data: { current: {} } });
  rects.set('unassign-zone', rect(24, 760, 327, 48));
  return { droppableContainers: containers, droppableRects: rects };
}

const at = (base, x, y) => ({ ...base, pointerCoordinates: { x, y }, collisionRect: rect(x - 40, y - 16, 80, 32) });
const keyboard = (base, x, y) => ({ ...base, pointerCoordinates: null, collisionRect: rect(x - 40, y - 16, 80, 32) });
const winner = (collisions) => collisions[0]?.id ?? null;

describe('F-1: 캔버스에 가려진 파트 카드는 드롭 대상이 아니다', () => {
  const detect = loadCollisionDetection();

  test('재현 조건 대조군: 원본 pointerWithin 은 가려진 카드를 고른다', () => {
    const hidden = scene([['part-1', 20, 450]]); // 화면 y=651~771, 팀 풀 위
    assert.equal(winner(pointerWithin(at(hidden, 100, 680))), 'part-1');
    assert.equal(winner(rectIntersection(keyboard(hidden, 100, 680))), 'part-1');
  });

  for (const zoom of [0.5, 0.75, 1]) {
    test(`확대 ${zoom * 100}%: 팀 풀 위에서는 대상 없음, 보이는 카드는 선택 (포인터·키보드)`, () => {
      const base = scene([['part-1', 20, 450 / zoom], ['part-2', 20, 40]], { zoom });
      assert.equal(winner(detect(at(base, 100, 680))), null);
      assert.equal(winner(detect(keyboard(base, 100, 680))), null);
      const y = 201 + 40 * zoom + 30 * zoom;
      assert.equal(winner(detect(at(base, 13 + 100 * zoom, y))), 'part-2');
      assert.equal(winner(detect(keyboard(base, 13 + 100 * zoom, y))), 'part-2');
    });
  }

  test('일부만 보이는 카드: 보이는 부분만 인정', () => {
    const base = scene([['part-1', 20, 340]]); // y=541~661, 캔버스 표시 하단 599
    assert.equal(winner(detect(at(base, 100, 590))), 'part-1');
    assert.equal(winner(detect(at(base, 100, 620))), null);
  });

  test('스크롤해 위로 가려진 카드도 제외', () => {
    const base = scene([['part-1', 20, 40]], { scrollY: 200 }); // y=41~161
    assert.equal(winner(detect(at(base, 100, 100))), null);
  });

  test('해제 영역: 가려진 카드와 겹쳐도 unassign-zone', () => {
    const base = scene([['part-1', 20, 540]]); // y=741~861, 해제 영역 760~808 을 덮음
    for (const args of [at(base, 100, 784), keyboard(base, 100, 784)]) {
      assert.deepEqual(detect(args).map((c) => c.id), ['unassign-zone']);
    }
  });

  test('입력 droppableRects 를 변경하지 않는다', () => {
    const base = scene([['part-1', 20, 450], ['part-2', 20, 340]]);
    const snapshot = JSON.stringify([...base.droppableRects]);
    detect(at(base, 100, 590));
    assert.equal(JSON.stringify([...base.droppableRects]), snapshot);
  });

  test('캔버스 스크롤 컨테이너에 data-flow-viewport 표시', () => {
    assert.match(read('src/components/FlowCanvas.tsx'), /ref=\{scroller\}\s+data-flow-viewport\b[\s\S]{0,200}overflow-auto/);
  });
});

// ---------------------------------------------------------------------------
// F-2
// ---------------------------------------------------------------------------
const element = (type, props) => ({ type, props });

function loadProjectFormModal() {
  const module = { exports: {} };
  let slots = [];
  let cursor = 0;
  const useState = (initial) => {
    const index = cursor++;
    if (!(index in slots)) slots[index] = initial;
    return [slots[index], (value) => (slots[index] = value)];
  };
  const stubs = {
    react: { useState },
    'react/jsx-runtime': { jsx: element, jsxs: element, Fragment: 'Fragment' },
    '../phrases': { PHRASES: { projects: {}, common: {} } },
    '../ui': { ui: {} },
    './FormModal': { FormModal: 'FormModal' },
  };
  new Function('require', 'module', 'exports', transpile(read('src/components/ProjectFormModal.tsx')))(
    (name) => {
      assert.ok(name in stubs, `예상하지 못한 import: ${name}`);
      return stubs[name];
    },
    module,
    module.exports,
  );

  /** 모달 한 개를 띄운다. 입력을 바꿀 때마다 다시 렌더링한다. */
  return (props) => {
    slots = [];
    const sent = [];
    const render = () => {
      cursor = 0;
      return module.exports.ProjectFormModal({
        departments: [{ id: 1, name: 'X' }, { id: 2, name: 'Y' }],
        onClose: () => {},
        onCreate: async (input) => sent.push(input),
        onUpdate: async (changes) => sent.push(changes),
        ...props,
      });
    };
    const find = (node, match) => {
      if (Array.isArray(node)) return node.map((child) => find(child, match)).find(Boolean);
      if (!node || typeof node !== 'object') return undefined;
      return match(node) ? node : find(node.props?.children, match);
    };
    const input = (match) => find(render(), match).props;
    return {
      checkbox: () => input((n) => n.type === 'input' && n.props.type === 'checkbox'),
      setName: (value) => input((n) => n.type === 'input' && n.props.maxLength === 50).onChange({ target: { value } }),
      setSecret: (checked) => input((n) => n.props?.type === 'checkbox').onChange({ target: { checked } }),
      setDepartment: (value) => input((n) => n.type === 'select').onChange({ target: { value: String(value) } }),
      async submit() {
        await render().props.onSubmit();
        return sent.at(-1);
      },
    };
  };
}

describe('F-2: 프로젝트 모달의 is_secret 전송', () => {
  const open = loadProjectFormModal();
  const project = (isSecret) => ({ id: 9, department_id: 1, name: '원래', description: '', is_secret: isSecret });
  const stale = { department_id: 2, is_admin: false }; // 화면의 부서 정보가 오래된 상태
  const member = { department_id: 1, is_admin: false };
  const admin = { department_id: 2, is_admin: true };

  test('부서 정보가 오래돼도 비밀 프로젝트 수정은 is_secret 을 보내지 않고 체크를 유지', async () => {
    const modal = open({ user: stale, project: project(true) });
    assert.deepEqual([modal.checkbox().checked, modal.checkbox().disabled], [true, true]);
    modal.setName('새이름');
    assert.deepEqual(await modal.submit(), { name: '새이름' });
  });

  test('타 부서 공개 프로젝트 수정도 is_secret 미전송, 체크 해제·비활성', async () => {
    const modal = open({ user: stale, project: project(false) });
    assert.deepEqual([modal.checkbox().checked, modal.checkbox().disabled], [false, true]);
    modal.setName('새이름');
    assert.deepEqual(await modal.submit(), { name: '새이름' });
  });

  test('같은 부서 사용자·관리자는 비밀 설정·해제가 전송된다', async () => {
    for (const user of [member, admin]) {
      for (const before of [true, false]) {
        const modal = open({ user, project: project(before) });
        assert.equal(modal.checkbox().disabled, false);
        modal.setSecret(!before);
        assert.deepEqual(await modal.submit(), { is_secret: !before });
      }
      assert.deepEqual(await open({ user, project: project(true) }).submit(), {});
    }
  });

  test('생성 모드: 자기 부서·관리자는 비밀 가능', async () => {
    for (const [user, department] of [[member, 1], [admin, 1]]) {
      const modal = open({ user });
      modal.setDepartment(department);
      modal.setName('신규');
      modal.setSecret(true);
      assert.deepEqual(await modal.submit(), { department_id: department, name: '신규', description: '', is_secret: true });
    }
  });

  test('생성 모드: 비밀 체크 후 타 부서로 바꾸면 해제·비활성, false 전송', async () => {
    const modal = open({ user: member });
    modal.setName('신규');
    modal.setSecret(true);
    modal.setDepartment(2);
    assert.deepEqual([modal.checkbox().checked, modal.checkbox().disabled], [false, true]);
    assert.equal((await modal.submit()).is_secret, false);
    modal.setDepartment(1);
    assert.equal(modal.checkbox().checked, true, '자기 부서로 돌아오면 선택값 복원');
  });
});
