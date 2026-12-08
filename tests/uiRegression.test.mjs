// QA 결함 F-1(가려진 파트 카드의 팀 드롭)·F-2(수정 저장 시 비밀 해제) 회귀 테스트.
// DOM 테스트 도구가 없으므로 실제 소스를 typescript 로 변환해 실행한다. 화면 사각형과 React 훅은 모의값이다.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, test } from 'node:test';
import { pointerWithin, rectIntersection } from '@dnd-kit/core';
import { cardWidthFor, computeEdgePath, computeSharedMidX } from '../src/flowPath.js';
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

/**
 * 모바일 배치: 캔버스 보이는 영역 y=200~600(테두리 1px), 그 아래 팀 풀과 해제 영역.
 * 카드 위치는 저장 좌표 × zoom, 폭은 cardWidthFor(zoom), 높이(글자 크기 유지)는 배율에 비례하지 않는다.
 */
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
    rects.set(id, rect(13 + x * zoom, 201 + (y - scrollY) * zoom, cardWidthFor(zoom), 120));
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

// ---------------------------------------------------------------------------
// 작업 흐름 배율·연결선 (01_PLAN 1.1·1.2)
// ---------------------------------------------------------------------------
/** 소스를 변환해 모의 require 로 실행 */
function loadModule(file, stubs) {
  const module = { exports: {} };
  new Function('require', 'module', 'exports', transpile(read(file)))(
    (name) => {
      assert.ok(name in stubs, `예상하지 못한 import: ${name}`);
      return stubs[name];
    },
    module,
    module.exports,
  );
  return module.exports;
}

const jsxRuntime = { jsx: element, jsxs: element, Fragment: 'Fragment' };
/** 어떤 문구 키를 읽거나 호출해도 문자열이 되는 모의값 */
const phrases = () =>
  new Proxy(function () {}, {
    get: (_, key) => (key === Symbol.toPrimitive ? () => '문구' : phrases()),
    apply: () => '문구',
  });

function findAll(node, match, found = []) {
  if (Array.isArray(node)) node.forEach((child) => findAll(child, match, found));
  else if (node && typeof node === 'object') {
    if (match(node)) found.push(node);
    findAll(node.props?.children, match, found);
  }
  return found;
}

/** FlowCanvas 를 모의 훅으로 렌더링한다. 카드 높이는 onHeight 를 부르기 전에는 120. */
function openCanvas({ parts, edges = [], canEdit = true, scroll = { scrollLeft: 0, scrollTop: 0 } }) {
  const slots = [];
  let cursor = 0;
  const slot = (initial) => {
    const index = cursor++;
    if (!(index in slots)) slots[index] = initial();
    return index;
  };
  const react = {
    useState: (initial) => {
      const index = slot(() => initial);
      return [slots[index], (value) => (slots[index] = typeof value === 'function' ? value(slots[index]) : value)];
    },
    useRef: (initial) => slots[slot(() => ({ current: initial }))],
    useMemo: (factory) => factory(),
    useEffect: () => {},
  };
  const { FlowCanvas } = loadModule('src/components/FlowCanvas.tsx', {
    react,
    'react/jsx-runtime': jsxRuntime,
    '../flowPath': { cardWidthFor, computeEdgePath, computeSharedMidX },
    '../phrases': { PHRASES: phrases() },
    '../ui': { ui: {} },
    './icons': { TrashIcon: 'TrashIcon' },
    './PartCard': { PartCard: 'PartCard' },
    './StatusLegend': { StatusLegend: 'StatusLegend' },
  });
  const calls = { move: [], add: [] };
  const render = () => {
    cursor = 0;
    const tree = FlowCanvas({
      parts,
      edges,
      partTeams: [],
      teamsById: new Map(),
      user: {},
      canEdit,
      busyParts: new Set(),
      selection: null,
      onInteractionChange: () => {},
      onMovePart: (...args) => calls.move.push(args),
      onAddPart: (position) => calls.add.push(position),
    });
    for (const node of findAll(tree, (n) => n.props?.ref)) {
      node.props.ref.current =
        'data-flow-viewport' in node.props ? scroll : { getBoundingClientRect: () => ({ left: 13, top: 201 }) };
    }
    return tree;
  };
  render();
  const all = (match) => findAll(render(), match);
  const cards = () => all((n) => n.type === 'PartCard').map((n) => n.props);
  /** 배율 버튼(aria-pressed)이 아닌 일반 버튼 */
  const buttons = () => all((n) => n.type === 'button' && n.props['aria-pressed'] === undefined).map((n) => n.props);
  return {
    calls,
    all,
    cards,
    buttons,
    zoom: (level) => {
      all((n) => n.type === 'button' && n.props['aria-pressed'] !== undefined)[[0.5, 0.75, 1].indexOf(level)].props.onClick();
      render();
    },
    surface: () => all((n) => n.type === 'div' && n.props.ref && !('data-flow-viewport' in n.props))[0].props,
    lines: () => all((n) => n.type === 'path' && n.props.markerEnd).map((n) => n.props),
    hits: () => all((n) => n.type === 'path' && n.props.role === 'button').map((n) => n.props),
    /** index 번째 카드의 핸들을 (dx, dy) 화면 px 만큼 끈다 */
    drag(index, dx, dy) {
      const event = (x, y) => ({
        isPrimary: true,
        pointerType: 'mouse',
        button: 0,
        pointerId: 1,
        clientX: x,
        clientY: y,
        preventDefault() {},
        stopPropagation() {},
        currentTarget: { setPointerCapture() {}, hasPointerCapture: () => false },
      });
      cards()[index].handleHandlers.onPointerDown(event(300, 400));
      cards()[index].handleHandlers.onPointerMove(event(300 + dx, 400 + dy));
      cards()[index].handleHandlers.onPointerUp(event(300 + dx, 400 + dy));
    },
  };
}

describe('FlowCanvas 배율: 좌표 변환과 저장', () => {
  const parts = () => [
    { id: 1, name: 'A', pos_x: 40, pos_y: 80 },
    { id: 2, name: 'B', pos_x: 640, pos_y: 400 },
  ];
  const edges = [{ id: 5, from_part_id: 1, to_part_id: 2 }];

  for (const zoom of [0.5, 0.75, 1]) {
    test(`${zoom * 100}%: 화면 좌표 = 저장 좌표 × zoom, scale 미적용, 연결선이 포트에 정렬`, () => {
      const canvas = openCanvas({ parts: parts(), edges });
      canvas.zoom(zoom);
      assert.deepEqual(canvas.cards().map((c) => [c.x, c.y, c.zoom]), [
        [40 * zoom, 80 * zoom, zoom],
        [640 * zoom, 400 * zoom, zoom],
      ]);
      assert.deepEqual(Object.keys(canvas.surface().style).sort(), ['height', 'width']);

      canvas.cards()[0].onHeight(160);
      canvas.cards()[1].onHeight(100);
      const from = { x: 40 * zoom + cardWidthFor(zoom), y: 80 * zoom + 80 };
      const to = { x: 640 * zoom, y: 400 * zoom + 50 };
      const expected = computeEdgePath(from, to, { fromHeight: 160, toHeight: 100 });
      assert.equal(canvas.lines()[0].d, expected.d);
      assert.equal(canvas.hits()[0].d, expected.d, '클릭 판정 path 는 표시 path 와 동일');
    });

    test(`${zoom * 100}%: 드래그 저장은 100% 기준 정수 0..20000, 움직이지 않으면 저장 안 함`, () => {
      const canvas = openCanvas({ parts: parts() });
      canvas.zoom(zoom);
      canvas.drag(0, 0, 0);
      assert.deepEqual(canvas.calls.move, []);
      canvas.drag(0, 30, 15);
      canvas.drag(0, -90000, -90000);
      canvas.drag(1, 90000, 90000);
      assert.deepEqual(canvas.calls.move, [
        [1, Math.round(40 + 30 / zoom), Math.round(80 + 15 / zoom)],
        [1, 0, 0],
        [2, 20000, 20000],
      ]);
    });

    test(`${zoom * 100}%: 파트 추가 좌표는 스크롤 위치를 100% 기준으로 환산`, () => {
      const canvas = openCanvas({ parts: [], scroll: { scrollLeft: 300, scrollTop: 150 } });
      canvas.zoom(zoom);
      canvas.buttons()[0].onClick();
      assert.deepEqual(canvas.calls.add, [{ x: Math.round(300 / zoom + 40), y: Math.round(150 / zoom + 40) }]);
    });

    test(`${zoom * 100}%: 캔버스가 모든 카드(실측 높이)를 포함`, () => {
      const canvas = openCanvas({
        parts: [{ id: 1, name: 'A', pos_x: 3000, pos_y: 0 }, { id: 2, name: 'B', pos_x: 100, pos_y: 2000 }],
        edges: [{ id: 5, from_part_id: 1, to_part_id: 2 }],
      });
      canvas.zoom(zoom);
      canvas.cards()[0].onHeight(5000);
      const { width, height } = canvas.surface().style;
      assert.ok(width >= 3000 * zoom + cardWidthFor(zoom), `폭: ${width}`);
      assert.ok(height >= 5000 + 16, `우회선·카드가 잘림: ${height}`);
    });
  }

  test('선택한 연결은 마지막에 그리고 삭제 버튼은 경로 mid 에 둔다', () => {
    const three = [...parts(), { id: 3, name: 'C', pos_x: 640, pos_y: 40 }];
    const canvas = openCanvas({ parts: three, edges: [...edges, { id: 6, from_part_id: 1, to_part_id: 3 }] });
    const first = canvas.hits()[0].d;
    canvas.hits()[0].onClick();
    assert.equal(canvas.lines().at(-1).d, first);
    assert.equal(canvas.lines().at(-1).markerEnd, 'url(#flow-arrow-active)');
    const from = { x: 280, y: 140 };
    const shared = computeSharedMidX([
      { id: 5, from, to: { x: 640, y: 460 } },
      { id: 6, from, to: { x: 640, y: 100 } },
    ]);
    const { mid } = computeEdgePath(from, { x: 640, y: 460 }, { midX: shared.get(5), fromHeight: 120, toHeight: 120 });
    assert.deepEqual(canvas.buttons().find((b) => b.style).style, { left: mid.x, top: mid.y });
  });

  test('편집 권한이 없으면 연결 클릭 영역·파트 추가 버튼이 없다', () => {
    const canvas = openCanvas({ parts: parts(), edges, canEdit: false });
    assert.equal(canvas.hits().length, 0);
    assert.equal(canvas.lines().length, 1);
    assert.equal(canvas.buttons().length, 0);
  });

  test('없는 파트를 가리키는 연결은 그리지 않는다', () => {
    const canvas = openCanvas({ parts: parts(), edges: [{ id: 9, from_part_id: 1, to_part_id: 99 }] });
    assert.equal(canvas.lines().length, 0);
  });

  test('화살표 마커 2종: 끝점 기준(refX=10)·orient=auto·userSpaceOnUse', () => {
    const markers = openCanvas({ parts: [] }).all((n) => n.type === 'marker').map((n) => n.props);
    assert.deepEqual(markers.map((m) => m.id), ['flow-arrow', 'flow-arrow-active']);
    for (const m of markers) {
      assert.deepEqual(
        [m.viewBox, m.refX, m.refY, m.markerWidth, m.markerHeight, m.markerUnits, m.orient],
        ['0 0 10 10', '10', '5', '10', '10', 'userSpaceOnUse', 'auto'],
      );
    }
  });

  test('캔버스·카드 소스에 CSS 축소(scale)가 남아 있지 않다', () => {
    for (const file of ['src/components/FlowCanvas.tsx', 'src/components/PartCard.tsx']) {
      assert.doesNotMatch(read(file), /scale\(|\bscale-\d|\bzoom:\s*zoom/, file);
    }
  });
});

/** path d → 꺾은선 (Q 코너는 제어점을 지나는 것으로 근사) */
const polyline = (d) => {
  const numbers = d.match(/-?\d+(\.\d+)?(e-?\d+)?/g).map(Number);
  return numbers.flatMap((value, i) => (i % 2 === 0 ? [{ x: value, y: numbers[i + 1] }] : []));
};

function distanceTo(point, line) {
  return Math.min(
    ...line.slice(1).map((b, i) => {
      const a = line[i];
      const lengthSq = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
      const t = lengthSq === 0 ? 0 : Math.max(0, Math.min(1, ((point.x - a.x) * (b.x - a.x) + (point.y - a.y) * (b.y - a.y)) / lengthSq));
      return Math.hypot(point.x - a.x - t * (b.x - a.x), point.y - a.y - t * (b.y - a.y));
    }),
  );
}

/** 그린 순서의 클릭 path 중, 뒤에 그린 선(14px 클릭 폭)에 덮이지 않은 길이(px) */
function exposedLengths(hits) {
  const lines = hits.map((hit) => polyline(hit.d));
  return lines.map((line, index) => {
    let exposed = 0;
    for (let i = 1; i < line.length; i += 1) {
      const a = line[i - 1];
      const b = line[i];
      const steps = Math.floor(Math.hypot(b.x - a.x, b.y - a.y));
      for (let s = 0; s < steps; s += 1) {
        const point = { x: a.x + ((b.x - a.x) * s) / steps, y: a.y + ((b.y - a.y) * s) / steps };
        if (lines.slice(index + 1).every((other) => distanceTo(point, other) > 7)) exposed += 1;
      }
    }
    return exposed;
  });
}

const permutations = (list) =>
  list.length <= 1 ? [list] : list.flatMap((head, i) => permutations(list.filter((_, j) => j !== i)).map((rest) => [head, ...rest]));

describe('QA D-1: 겹치는 연결도 모두 누를 수 있다', () => {
  const column = (ids, x) => ids.map((id, row) => ({ id, name: `${id}`, pos_x: x, pos_y: 40 + row * 300 }));
  const complete = (froms, tos) =>
    froms.flatMap((from) => tos.map((to) => ({ id: from * 100 + to, from_part_id: from, to_part_id: to })));
  const assertAllExposed = (parts, edges, zoom, label) => {
    const canvas = openCanvas({ parts, edges });
    canvas.zoom(zoom);
    const hits = canvas.hits();
    assert.equal(hits.length, edges.length);
    const lengths = exposedLengths(hits);
    assert.ok(lengths.every((length) => length >= 5), `${label} ${zoom}: ${lengths}`);
  };

  for (const zoom of [0.5, 0.75, 1]) {
    test(`${zoom * 100}%: 2x2 완전 연결은 생성 순서 24가지 모두 4개 선택 가능`, () => {
      const parts = [...column([1, 2], 40), ...column([3, 4], 440)];
      for (const order of permutations(complete([1, 2], [3, 4]))) {
        assertAllExposed(parts, order, zoom, order.map((e) => e.id).join(','));
      }
    });

    test(`${zoom * 100}%: 3x3 완전 연결 9개 선택 가능`, () => {
      assertAllExposed([...column([1, 2, 3], 40), ...column([4, 5, 6], 440)], complete([1, 2, 3], [4, 5, 6]), zoom, '3x3');
    });
  }
});

describe('QA D-3: 왼쪽 끝 카드의 우회 진입부', () => {
  for (const zoom of [0.5, 0.75, 1]) {
    test(`${zoom * 100}%: pos_x=0 도착 경로가 surface 왼쪽 여백 24px 안에 있고 SVG 가 자르지 않는다`, () => {
      const canvas = openCanvas({
        parts: [{ id: 1, name: 'E', pos_x: 720, pos_y: 40 }, { id: 2, name: 'Z', pos_x: 0, pos_y: 400 }],
        edges: [{ id: 5, from_part_id: 1, to_part_id: 2 }],
      });
      canvas.zoom(zoom);
      const minX = Math.min(...polyline(canvas.lines()[0].d).map((p) => p.x));
      assert.ok(minX < 0 && minX - 1 >= -24, `minX=${minX}`);
      assert.match(canvas.surface().className, /(^|\s)ml-6(\s|$)/);
      assert.match(canvas.all((n) => n.type === 'svg')[0].props.className, /(^|\s)overflow-visible(\s|$)/);
    });
  }
});

describe('QA D-5: 같은 줄의 건너뛰기 연결 우회', () => {
  const rowParts = (y, count = 3) =>
    Array.from({ length: count }, (_, i) => ({ id: i + 1, name: `${i + 1}`, pos_x: 40 + i * 400, pos_y: y }));
  const edge = (from, to) => ({ id: from * 10 + to, from_part_id: from, to_part_id: to });
  const skip = [edge(1, 2), edge(2, 3), edge(1, 3)];
  /** 그린 순서대로 각 연결 경로의 y 범위 [최소, 최대] */
  const ranges = (canvas) =>
    canvas.lines().map(({ d }) => {
      const ys = polyline(d).map((p) => p.y);
      return [Math.min(...ys), Math.max(...ys)];
    });
  const open = (options, zoom) => {
    const canvas = openCanvas(options);
    canvas.zoom(zoom);
    return canvas;
  };

  for (const zoom of [0.5, 0.75, 1]) {
    test(`${zoom * 100}%: A→C 만 카드 위로 우회하고 모두 누를 수 있다`, () => {
      const canvas = open({ parts: rowParts(100), edges: skip }, zoom);
      const portY = 100 * zoom + 60;
      // 긴 연결부터 그리므로 첫 번째가 A→C
      assert.deepEqual(ranges(canvas), [[100 * zoom - 16, portY], [portY, portY], [portY, portY]]);
      assert.ok(exposedLengths(canvas.hits()).every((length) => length >= 5));
    });

    test(`${zoom * 100}%: 맨 윗줄(y=0)은 아래로 우회하고 캔버스 높이에 포함`, () => {
      const canvas = open({ parts: rowParts(0), edges: skip }, zoom);
      canvas.cards()[1].onHeight(900);
      canvas.cards()[0].onHeight(900);
      canvas.cards()[2].onHeight(900);
      const [min, max] = ranges(canvas)[0];
      assert.equal(min, 450);
      assert.equal(max, 916);
      assert.ok(canvas.surface().style.height >= max + 16);
    });

    test(`${zoom * 100}%: A→C·B→D·A→D 우회선은 서로 다른 높이이며 모두 누를 수 있다`, () => {
      const edges = [edge(1, 2), edge(2, 3), edge(3, 4), edge(1, 3), edge(2, 4), edge(1, 4)];
      const canvas = open({ parts: rowParts(100, 4), edges }, zoom);
      const tops = ranges(canvas).map(([min]) => min).filter((min) => min < 100 * zoom);
      assert.deepEqual(tops.sort((a, b) => a - b), [100 * zoom - 40, 100 * zoom - 28, 100 * zoom - 16]);
      assert.ok(exposedLengths(canvas.hits()).every((length) => length >= 5));
    });
  }

  test('포트 높이 차 8px 까지는 우회', () => {
    const canvas = openCanvas({ parts: rowParts(100), edges: skip });
    canvas.cards()[2].onHeight(136);
    assert.equal(ranges(canvas)[0][0], 84);
  });

  test('도착 카드가 높아져 포트 높이 차가 8px 를 넘어도 중간 카드가 두 포트를 덮으면 우회', () => {
    for (const zoom of [0.5, 0.75, 1]) {
      for (const extra of [18, 60, 100]) {
        const canvas = open({ parts: rowParts(100), edges: skip }, zoom);
        canvas.cards()[2].onHeight(120 + extra);
        assert.equal(ranges(canvas)[0][0], 100 * zoom - 16, `${zoom} +${extra}`);
        assert.ok(exposedLengths(canvas.hits()).every((length) => length >= 5), `${zoom} +${extra}`);
      }
    }
  });

  /** 우회 대상이 아니면 순수 함수(avoid 없음)의 결과와 같아야 한다 */
  const assertUnchanged = (parts, edges, zoom) => {
    const canvas = open({ parts, edges }, zoom);
    const width = cardWidthFor(zoom);
    const byId = new Map(parts.map((p) => [p.id, p]));
    const links = edges.map((e) => {
      const a = byId.get(e.from_part_id);
      const b = byId.get(e.to_part_id);
      return {
        id: e.id,
        from: { x: a.pos_x * zoom + width, y: a.pos_y * zoom + 60 },
        to: { x: b.pos_x * zoom, y: b.pos_y * zoom + 60 },
      };
    });
    const shared = computeSharedMidX(links);
    const expected = links.map(
      (l) => computeEdgePath(l.from, l.to, { fromHeight: 120, toHeight: 120, midX: shared.get(l.id) }).d,
    );
    assert.deepEqual(canvas.lines().map((l) => l.d).sort(), expected.sort());
  };

  test('우회 대상이 아닌 배치는 경로가 바뀌지 않는다', () => {
    const at = (id, x, y) => ({ id, name: `${id}`, pos_x: x, pos_y: y });
    const quad = [at(1, 40, 40), at(2, 40, 340), at(3, 440, 40), at(4, 440, 340)];
    const layouts = [
      [quad, [edge(1, 4), edge(1, 3), edge(2, 4), edge(2, 3)]],
      [rowParts(100), [edge(1, 2), edge(2, 3)]], // 가로막는 카드 없음
      [[at(1, 40, 100), at(2, 440, 600), at(3, 840, 100)], [edge(1, 3)]], // 제3의 카드가 줄 밖
      [[at(1, 40, 100), at(2, 440, 250), at(3, 840, 400)], [edge(1, 3)]], // 대각선 연결
      [[at(1, 840, 100), at(2, 440, 100), at(3, 40, 100)], [edge(1, 3)]], // 역방향
    ];
    for (const zoom of [0.5, 0.75, 1]) {
      for (const [parts, edges] of layouts) assertUnchanged(parts, edges, zoom);
    }
  });
});

// ---------------------------------------------------------------------------
// 개선 요청·오류 신고 UI (02_TASKS 5장 7)
// ---------------------------------------------------------------------------
describe('모달 스택: Escape 는 최상위 모달만', () => {
  /** Modal 을 모의 훅으로 마운트한다. window 리스너·포커스는 기록용 모의값이다. */
  function openStack() {
    const listeners = new Set();
    const window = {
      addEventListener: (type, fn) => type === 'keydown' && listeners.add(fn),
      removeEventListener: (type, fn) => type === 'keydown' && listeners.delete(fn),
    };
    let effects = [];
    const react = {
      useId: () => 'id',
      useRef: (current) => ({ current }),
      useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
      useEffect: (fn) => effects.push(fn),
    };
    const stubs = {
      react,
      'react/jsx-runtime': jsxRuntime,
      'react-dom': { createPortal: (node) => node },
      './ModalHeader': { ModalHeader: 'ModalHeader' },
    };
    const module = { exports: {} };
    new Function('require', 'module', 'exports', 'window', 'document', 'HTMLElement', transpile(read('src/components/Modal.tsx')))(
      (name) => {
        assert.ok(name in stubs, `예상하지 못한 import: ${name}`);
        return stubs[name];
      },
      module,
      module.exports,
      window,
      { activeElement: null },
      class {},
    );
    const mount = (onClose, props = {}) => {
      effects = [];
      const tree = module.exports.Modal({ title: '제목', onClose, children: null, ...props });
      const cleanups = effects.map((fn) => fn());
      return { tree, unmount: () => cleanups.forEach((fn) => fn?.()) };
    };
    const press = (key, extra = {}) => [...listeners].forEach((fn) => fn({ key, ...extra }));
    return { mount, press, listeners };
  }

  test('겹친 모달에서 맨 위 1개만 닫고, 닫힌 뒤에는 다음 모달이 대상', () => {
    const stack = openStack();
    const closed = [];
    const lower = stack.mount(() => closed.push('lower'));
    const upper = stack.mount(() => closed.push('upper'));
    assert.equal(stack.listeners.size, 1, '전역 리스너는 1개');
    assert.deepEqual([lower.tree.props.style.zIndex, upper.tree.props.style.zIndex], [50, 51]);
    stack.press('Enter');
    stack.press('Escape', { isComposing: true });
    stack.press('Escape');
    assert.deepEqual(closed, ['upper']);
    upper.unmount();
    stack.press('Escape');
    assert.deepEqual(closed, ['upper', 'lower']);
    lower.unmount();
    assert.equal(stack.listeners.size, 0);
  });

  test('hideFeedback 은 헤더로 전달(기본 false)', () => {
    const stack = openStack();
    const header = (tree) => findAll(tree, (n) => n.type === 'ModalHeader')[0].props;
    assert.equal(header(stack.mount(() => {}).tree).hideFeedback, false);
    assert.equal(header(stack.mount(() => {}, { hideFeedback: true }).tree).hideFeedback, true);
  });
});

describe('망치 버튼·피드백 모달', () => {
  const realPhrases = () => loadModule('src/phrases.ts', {});
  const hammer = (context) => {
    const { HammerButton } = loadModule('src/components/HammerButton.tsx', {
      'react/jsx-runtime': jsxRuntime,
      '../phrases': realPhrases(),
      '../ui': { ui: {} },
      './FeedbackContext': { useFeedback: () => context },
      './icons': { HammerIcon: 'HammerIcon' },
    });
    return (props) => HammerButton(props);
  };
  const badge = (node) => findAll(node, (n) => n.type === 'span').map((n) => n.props.children);
  const context = (is_admin, needsReviewCount, log = []) => ({
    user: { is_admin },
    needsReviewCount,
    openFeedback: () => log.push(['list']),
    openQuickReport: (name) => log.push(['quick', name]),
  });

  test('비로그인(컨텍스트 없음)은 렌더하지 않는다', () => {
    assert.equal(hammer(null)({ slot: 'header' }), null);
    assert.equal(hammer(null)({ slot: 'modal', modalName: 'a' }), null);
  });

  test('배지는 관리자 헤더에만, 10 이상은 9+', () => {
    assert.deepEqual(badge(hammer(context(true, 9))({ slot: 'header' })), [9]);
    assert.deepEqual(badge(hammer(context(true, 10))({ slot: 'header' })), ['9+']);
    assert.deepEqual(badge(hammer(context(true, 0))({ slot: 'header' })), []);
    assert.deepEqual(badge(hammer(context(false, 5))({ slot: 'header' })), []);
    assert.deepEqual(badge(hammer(context(true, 5))({ slot: 'modal', modalName: 'a' })), []);
  });

  test('헤더는 목록 모달, 모달 헤더는 모달명과 함께 빠른 신고', () => {
    const log = [];
    const render = hammer(context(false, 0, log));
    render({ slot: 'header' }).props.onClick();
    const modal = render({ slot: 'modal', modalName: 'PIN 변경' });
    assert.equal(modal.props['data-feedback-slot'], 'modal');
    modal.props.onClick();
    assert.deepEqual(log, [['list'], ['quick', 'PIN 변경']]);
  });

  test('빠른 신고: 제목은 비우고 [유형 - 모달명] 접두어로 등록', async () => {
    for (const [pick, label] of [[null, '오류 신고'], ['improvement', '개선 요청']]) {
      const slots = [];
      let cursor = 0;
      const sent = [];
      let closed = 0;
      class FormError extends Error {}
      const { QuickReportModal } = loadModule('src/components/QuickReportModal.tsx', {
        react: {
          useState: (initial) => {
            const index = cursor++;
            if (!(index in slots)) slots[index] = initial;
            return [slots[index], (value) => (slots[index] = value)];
          },
        },
        'react/jsx-runtime': jsxRuntime,
        '../api': { api: { feedbackCreate: async (...args) => sent.push(args) } },
        '../phrases': realPhrases(),
        '../ui': { ui: {} },
        './FormModal': { FormModal: 'FormModal', FormError },
        './Toast': { useToast: () => () => {} },
      });
      const render = () => {
        cursor = 0;
        return QuickReportModal({ modalName: '팀 수정', onClose: () => closed++ });
      };
      assert.equal(render().props.hideFeedback, true);
      await assert.rejects(() => render().props.onSubmit(), FormError);
      if (pick) findAll(render(), (n) => n.type === 'input' && n.props.value === pick)[0].props.onChange();
      findAll(render(), (n) => n.type === 'textarea')[0].props.onChange({ target: { value: '  내용  ' } });
      await render().props.onSubmit();
      assert.deepEqual(sent, [['', `[${label} - 팀 수정]\n내용`]]);
      assert.equal(closed, 1);
    }
  });

  test('LoginView 에는 망치 버튼이 없고, 메인 헤더에는 있다', () => {
    assert.doesNotMatch(read('src/components/LoginView.tsx'), /Hammer/);
    assert.match(read('src/components/Header.tsx'), /<HammerButton slot="header" \/>/);
    assert.match(read('src/components/ModalHeader.tsx'), /!hideFeedback && <HammerButton slot="modal" modalName=\{title\} \/>/);
  });

  test('피드백 관련 모달은 hideFeedback', () => {
    const list = read('src/components/FeedbackModal.tsx');
    assert.match(list, /<Modal title=\{PHRASES\.feedback\.modalTitle\}[^>]*\bhideFeedback\b/);
    assert.match(list, /<ConfirmDeleteModal\b[\s\S]*?\bhideFeedback\b[\s\S]*?\/>/);
    assert.match(read('src/components/QuickReportModal.tsx'), /<FormModal\b[\s\S]*?\bhideFeedback\b/);
    for (const file of ['FormModal', 'ConfirmDeleteModal']) {
      assert.match(read(`src/components/${file}.tsx`), /hideFeedback=\{hideFeedback\}/, file);
    }
  });

  test('목록 폴링: 5000ms, 진행 중 항목이 없거나 변경 중이면 정지', () => {
    const source = read('src/components/FeedbackModal.tsx');
    assert.match(source, /const FEEDBACK_POLL_MS = 5000;/);
    assert.match(source, /intervalMs: FEEDBACK_POLL_MS, paused: !hasActive \|\| busy \|\| deleting !== null/);
    assert.match(source, /ACTIVE_STATUSES: FeedbackStatus\[\] = \['open', 'reviewing', 'in_progress'\];/);
    assert.match(read('src/usePolling.ts'), /document\.hidden/);
  });

  test('로그아웃 시 피드백 모달을 모두 닫고 배지를 초기화', () => {
    const body = read('src/App.tsx').match(/const signOutLocally = useCallback\(\(\) => \{([\s\S]*?)\n {2}\}, \[\]\);/)[1];
    for (const call of ['setFeedbackOpen(false)', 'setQuickReport(null)', 'setNeedsReviewCount(0)']) {
      assert.ok(body.includes(call), call);
    }
  });
});

describe('PartCard 배율: 폭만 줄고 글자 크기·기능 유지', () => {
  const { PartCard } = loadModule('src/components/PartCard.tsx', {
    react: { useRef: (current) => ({ current }), useLayoutEffect: () => {} },
    'react/jsx-runtime': jsxRuntime,
    '@dnd-kit/core': { useDroppable: () => ({ setNodeRef: () => {}, isOver: false }) },
    '../flowPath': { cardWidthFor },
    '../partStatus': { aggregatePartStatus: () => 'not_started' },
    '../permissions': { canChangePartTeamStatus: () => true },
    '../phrases': { PHRASES: phrases() },
    '../ui': { STATUS_PART: {}, ui: {} },
    './icons': {},
    './PartTeamChip': { PartTeamChip: 'PartTeamChip' },
  });
  const card = (zoom) =>
    PartCard({
      part: { id: 1, name: '제목', description: '설명' },
      x: 0,
      y: 0,
      zoom,
      partTeams: [{ part_id: 1, team_id: 2, status: 'done' }],
      teamsById: new Map(),
      user: {},
      canEdit: true,
      busy: false,
      moving: false,
      selection: null,
      connectFrom: null,
      handleHandlers: {},
      portHandlers: {},
    });
  const textClasses = (node) =>
    findAll(node, (n) => n.type === 'h3' || n.type === 'p').map((n) => [
      n.type,
      n.props.className.match(/\btext-(xs|sm|base|lg|\[[^\]]+\])/)?.[0],
    ]);

  test('폭 240/180/150, 글자 크기 동일, 설명은 50% 에서만 생략', () => {
    assert.deepEqual([1, 0.75, 0.5].map((z) => card(z).props.style.width), [240, 180, 150]);
    assert.deepEqual(textClasses(card(1)), [['h3', 'text-sm'], ['p', 'text-xs']]);
    assert.deepEqual(textClasses(card(0.75)), textClasses(card(1)));
    assert.deepEqual(textClasses(card(0.5)), [['h3', 'text-sm']]);
  });

  test('모든 배율에서 드래그 핸들·출력 포트·편집·삭제·연결 버튼·팀 칩 유지', () => {
    for (const zoom of [0.5, 0.75, 1]) {
      const node = card(zoom);
      assert.equal(findAll(node, (n) => n.props?.role === 'button').length, 2, `${zoom}`);
      assert.equal(findAll(node, (n) => n.type === 'button').length, 3, `${zoom}`);
      assert.equal(findAll(node, (n) => n.type === 'PartTeamChip').length, 1);
    }
  });
});
