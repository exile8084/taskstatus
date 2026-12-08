// 작업 흐름 연결선 순수 함수 src/flowPath.js 단위 테스트 (01_PLAN 1.1, 02_TASKS 1.1·2).

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { cardWidthFor, computeEdgePath, computeSharedMidX } from '../src/flowPath.js';

const P = (x, y) => ({ x, y });
const PORT = 7;

/** d 를 명령 목록으로 분해. M·L·Q 외의 명령이나 유한하지 않은 좌표는 실패. */
function parse(d) {
  assert.match(d, /^M [-\d.e+ ,LQ]+$/, `허용 외 문자: ${d}`);
  return [...d.matchAll(/([MLQ])([^MLQ]*)/g)].map(([, command, body]) => {
    const numbers = body.trim().split(/[\s,]+/).map(Number);
    assert.equal(numbers.length, command === 'Q' ? 4 : 2, `${command} 인자 수: ${d}`);
    assert.ok(numbers.every(Number.isFinite), `좌표: ${d}`);
    return { command, numbers, end: P(numbers.at(-2), numbers.at(-1)) };
  });
}

/** 점이 직교 꺾은선 위에 있는지 */
const onPolyline = (point, points) =>
  points.slice(1).some((b, i) => {
    const a = points[i];
    const within = (v, p, q) => v >= Math.min(p, q) - 1e-9 && v <= Math.max(p, q) + 1e-9;
    return (
      (a.x === b.x && Math.abs(point.x - a.x) < 1e-9 && within(point.y, a.y, b.y)) ||
      (a.y === b.y && Math.abs(point.y - a.y) < 1e-9 && within(point.x, a.x, b.x))
    );
  });

/** 모든 경로가 지켜야 하는 불변 조건 */
function check(from, to, options = {}) {
  const result = computeEdgePath(from, to, options);
  const radius = options.portRadius ?? PORT;
  const commands = parse(result.d);
  const { points } = result;

  assert.deepEqual(points[0], from);
  assert.deepEqual(points.at(-1), P(to.x - radius, to.y), '끝점 = to.x - portRadius');
  assert.deepEqual(commands[0].end, from);
  assert.deepEqual(commands.at(-1).end, points.at(-1));
  for (let i = 1; i < points.length; i += 1) {
    assert.ok(points[i].x === points[i - 1].x || points[i].y === points[i - 1].y, '직교 구간');
  }
  // 끝단: 마지막 명령은 길이 > 0 의 수평 오른쪽 직선 (marker orient=auto 방향)
  const last = commands.at(-1);
  const before = commands.at(-2).end;
  assert.equal(last.command, 'L');
  assert.equal(last.end.y, before.y, `끝단 수평: ${result.d}`);
  assert.ok(last.end.x > before.x, `끝단 오른쪽: ${result.d}`);
  // 출발: 오른쪽으로 빠져나간다
  assert.equal(points[1].y, from.y);
  assert.ok(points[1].x > from.x, '출력 포트에서 오른쪽으로 출발');
  assert.ok(onPolyline(result.mid, points), `mid 가 경로 위: ${JSON.stringify(result.mid)}`);
  return result;
}

describe('computeEdgePath: 정상 방향', () => {
  test('수평 → 중앙 수직 → 수평, 코너 Q 2개', () => {
    const result = check(P(100, 100), P(300, 220));
    assert.equal(result.direction, 'forward');
    assert.deepEqual(result.points, [P(100, 100), P(196.5, 100), P(196.5, 220), P(293, 220)]);
    assert.deepEqual(result.mid, P(196.5, 160));
    assert.equal(parse(result.d).filter((c) => c.command === 'Q').length, 2);
  });

  test('위로 가는 연결도 동일', () => {
    const result = check(P(100, 400), P(300, 100));
    assert.equal(result.points.length, 4);
    assert.deepEqual(result.mid, P(196.5, 250));
  });

  test('동일 Y 는 직선, mid 는 선 중앙', () => {
    const result = check(P(100, 80), P(307, 80));
    assert.equal(result.d, 'M 100 80 L 300 80');
    assert.deepEqual(result.mid, P(200, 80));
  });

  test('동일 Y 에서는 지정 midX 를 무시', () => {
    assert.equal(computeEdgePath(P(0, 5), P(207, 5), { midX: 999 }).d, 'M 0 5 L 200 5');
  });

  for (const dy of [0.25, 1, 4, 12, -1, -12]) {
    test(`작은 dy=${dy}: 코너 반지름이 |dy|/2 이하로 줄어 되돌아가지 않음`, () => {
      const result = check(P(100, 100), P(300, 100 + dy));
      const ys = parse(result.d).map((c) => c.end.y);
      const sorted = [...ys].sort((a, b) => (dy > 0 ? a - b : b - a));
      assert.deepEqual(ys, sorted, `y 가 단조롭지 않음: ${result.d}`);
      const [, first] = parse(result.d);
      assert.ok(Math.abs(result.points[1].x - first.end.x) <= Math.abs(dy) / 2 + 1e-9);
    });
  }

  test('margin 경계: to.x - from.x = 24 는 역방향, 24.5·25 는 정상', () => {
    assert.equal(check(P(100, 100), P(124, 200)).direction, 'backward');
    assert.equal(check(P(100, 100), P(124.5, 200)).direction, 'forward');
    assert.equal(check(P(100, 100), P(125, 200)).direction, 'forward');
  });

  test('좁은 간격(25~40px)에서도 x 가 되돌아가지 않음', () => {
    for (let gap = 25; gap <= 40; gap += 1) {
      for (const dy of [-200, -3, 0, 3, 200]) {
        const xs = parse(check(P(100, 300), P(100 + gap, 300 + dy)).d).map((c) => c.end.x);
        assert.deepEqual(xs, [...xs].sort((a, b) => a - b), `gap=${gap} dy=${dy}`);
      }
    }
  });

  test('margin < portRadius 로 호출해도 끝단은 오른쪽', () => {
    check(P(100, 100), P(103, 200), { margin: 0 });
  });

  test('지정 midX 사용, 범위를 벗어나면 시작~끝점 안쪽으로 제한', () => {
    const at = (midX) => check(P(100, 100), P(307, 200), { midX }).points[1].x;
    assert.equal(at(150), 150);
    assert.equal(at(-1000), 110);
    assert.equal(at(1000), 290);
    assert.equal(at(NaN), 200);
    assert.equal(at(Infinity), 200);
    assert.equal(at(undefined), 200);
  });
});

describe('computeEdgePath: 역방향·겹침', () => {
  const heights = { fromHeight: 150, toHeight: 90 };

  /** 우회 수평선이 두 카드(포트 y ± 높이/2)의 위 또는 아래 clearance 이상 바깥 */
  function assertOutside(result, from, to, { fromHeight = 0, toHeight = 0 } = {}) {
    const y = result.points[2].y;
    const top = Math.min(from.y - fromHeight / 2, to.y - toHeight / 2);
    const bottom = Math.max(from.y + fromHeight / 2, to.y + toHeight / 2);
    assert.ok(y <= top - 16 || y >= bottom + 16, `우회선 y=${y}, 카드 ${top}~${bottom}`);
    assert.equal(result.points[3].y, y);
    assert.equal(result.mid.y, y);
  }

  for (const [label, from, to] of [
    ['to.x == from.x', P(400, 300), P(400, 500)],
    ['완전 역방향', P(700, 300), P(100, 500)],
    ['역방향 동일 Y', P(700, 300), P(100, 300)],
    ['같은 점(겹침)', P(400, 300), P(400, 300)],
    ['margin 안쪽의 오른쪽', P(400, 300), P(420, 320)],
  ]) {
    test(label, () => {
      const result = check(from, to, heights);
      assert.equal(result.direction, 'backward');
      assert.equal(result.points.length, 6);
      assert.equal(result.points[1].x, from.x + 16, '출발 stub');
      assert.equal(result.points[4].x, to.x - PORT - 16, '진입 stub');
      assertOutside(result, from, to, heights);
      assert.equal(result.mid.x, (result.points[2].x + result.points[3].x) / 2);
    });
  }

  test('위·아래 중 짧은 쪽을 고른다', () => {
    // 위 = min(280, 200) - 16 = 184, 아래 = 416: 왕복 길이가 232 로 같음
    const tallTarget = computeEdgePath(P(500, 300), P(100, 300), { fromHeight: 40, toHeight: 200 });
    assert.equal(tallTarget.points[2].y, 184, '길이가 같으면 위');
    const down = computeEdgePath(P(500, 100), P(100, 600), { fromHeight: 100, toHeight: 300 });
    // 위 = 34, 아래 = 766: 위 왕복 632, 아래 왕복 832
    assert.equal(down.points[2].y, 34);
    const lopsided = computeEdgePath(P(500, 500), P(100, 600), { fromHeight: 600, toHeight: 20 });
    // 위 = 184 (왕복 732), 아래 = 816 (왕복 532)
    assert.equal(lopsided.points[2].y, 816);
  });

  test('minY: 위 우회선이 4 미만이면 아래로, 정확히 4 면 위', () => {
    const route = (y, options) => computeEdgePath(P(500, y), P(100, y), { fromHeight: 100, toHeight: 100, ...options }).points[2].y;
    assert.equal(route(70), 4);
    assert.equal(route(69), 69 + 50 + 16);
    assert.equal(route(0), 66);
    assert.equal(route(70, { minY: 5 }), 136);
  });

  test('stub·clearance 지정', () => {
    const result = computeEdgePath(P(500, 300), P(100, 300), { stub: 30, clearance: 40 });
    assert.deepEqual(result.points.map((p) => p.x), [500, 530, 530, 63, 63, 93]);
    assert.equal(result.points[2].y, 260);
  });
});

describe('computeEdgePath: 미리보기·불변성·전수', () => {
  test('미리보기(portRadius 0, 도착 높이 0): 끝점이 포인터 위치', () => {
    for (const pointer of [P(400, 260), P(100, 100), P(20, 20), P(210, 100)]) {
      const result = check(P(200, 100), pointer, { portRadius: 0, fromHeight: 120 });
      assert.deepEqual(result.points.at(-1), pointer);
    }
  });

  test('입력 객체를 변경하지 않고 별도 객체를 반환', () => {
    const from = Object.freeze(P(500, 300));
    const to = Object.freeze(P(100, 100));
    const options = Object.freeze({ fromHeight: 100, toHeight: 100, midX: 10 });
    const result = computeEdgePath(from, to, options);
    assert.notEqual(result.points[0], from);
    assert.equal(computeEdgePath(to, from, options).direction, 'forward');
  });

  test('격자 전수: 끝단 진입·직교·mid·역방향 우회 불변 조건', () => {
    const offsets = [-600, -150, -24, -1, 0, 1, 7, 23, 24, 25, 31, 44, 100, 800];
    const dys = [-500, -91, -10, -0.5, 0, 0.5, 10, 91, 500];
    const sizes = [0, 90, 400];
    for (const dx of offsets) {
      for (const dy of dys) {
        for (const fromHeight of sizes) {
          for (const toHeight of sizes) {
            const from = P(700, 600);
            const to = P(700 + dx, 600 + dy);
            const result = check(from, to, { fromHeight, toHeight });
            assert.equal(result.direction, dx > 24 ? 'forward' : 'backward');
            if (result.direction === 'backward') {
              const y = result.points[2].y;
              assert.ok(
                y <= Math.min(from.y - fromHeight / 2, to.y - toHeight / 2) - 16 ||
                  y >= Math.max(from.y + fromHeight / 2, to.y + toHeight / 2) + 16,
              );
            }
          }
        }
      }
    }
  });
});

describe('computeSharedMidX', () => {
  const edge = (id, from, to) => ({ id, from, to });

  test('분기 1→N: (from.x + 가장 가까운 끝점 x) / 2 를 공유', () => {
    const from = P(100, 300);
    const edges = [edge(1, from, P(307, 100)), edge(2, from, P(407, 300)), edge(3, from, P(507, 500))];
    const shared = computeSharedMidX(edges);
    assert.deepEqual([...shared], [[1, 200], [2, 200], [3, 200]]);
    for (const e of [edges[0], edges[2]]) {
      assert.equal(computeEdgePath(e.from, e.to, { midX: shared.get(e.id) }).points[1].x, 200);
    }
  });

  test('합류 N→1: (가장 오른쪽 from.x + 끝점 x) / 2 를 공유', () => {
    const to = P(507, 300);
    const edges = [edge(1, P(100, 100), to), edge(2, P(200, 300), to), edge(3, P(300, 500), to)];
    const shared = computeSharedMidX(edges);
    assert.deepEqual([...shared], [[1, 400], [2, 400], [3, 400]]);
    for (const e of [edges[0], edges[2]]) {
      assert.equal(computeEdgePath(e.from, e.to, { midX: shared.get(e.id) }).points[1].x, 400);
    }
  });

  test('분기와 합류가 겹치면 합류 우선', () => {
    const a = P(100, 100);
    const c = P(507, 100);
    const shared = computeSharedMidX([
      edge(1, a, c),
      edge(2, P(300, 300), c),
      edge(3, a, P(307, 400)),
    ]);
    assert.equal(shared.get(1), 400, '합류 그룹 값');
    assert.equal(shared.get(2), 400);
    assert.equal(shared.get(3), 200, '분기 그룹 값은 가장 가까운 끝점 기준');
  });

  test('그룹이 아닌 엣지·역방향 엣지는 제외 (역방향은 그룹 인원에도 세지 않음)', () => {
    const to = P(300, 100);
    assert.equal(computeSharedMidX([edge(1, P(0, 0), to)]).size, 0);
    assert.equal(computeSharedMidX([edge(1, P(0, 0), to), edge(2, P(600, 0), to)]).size, 0);
    assert.equal(computeSharedMidX([edge(1, P(0, 0), P(300, 0)), edge(2, P(0, 50), P(300, 90))]).size, 0);
    assert.equal(computeSharedMidX([]).size, 0);
  });

  test('입력을 변경하지 않는다', () => {
    const from = Object.freeze(P(0, 0));
    const edges = Object.freeze([
      Object.freeze(edge(1, from, Object.freeze(P(300, 0)))),
      Object.freeze(edge(2, from, Object.freeze(P(300, 200)))),
    ]);
    assert.equal(computeSharedMidX(edges).size, 2);
  });
});

describe('computeSharedMidX: 겹치는 그룹의 레인 분리 (QA D-1·D-4)', () => {
  const edge = (id, from, to) => ({ id, from, to });
  const A = P(280, 100);
  const B = P(280, 400);
  const C = P(440, 100);
  const D = P(440, 400);
  const k22 = [edge(1, A, D), edge(2, A, C), edge(3, B, D), edge(4, B, C)];

  test('2x2 완전 연결: 두 합류 그룹이 12px 벌어지고 그룹 안에서는 공유', () => {
    const shared = computeSharedMidX(k22);
    assert.deepEqual([2, 4, 1, 3].map((id) => shared.get(id)), [350.5, 350.5, 362.5, 362.5]);
  });

  test('입력 순서가 달라도 결과가 같다', () => {
    const sorted = (edges) => [...computeSharedMidX(edges)].sort((a, b) => a[0] - b[0]);
    const expected = sorted(k22);
    assert.deepEqual(sorted([...k22].reverse()), expected);
    assert.deepEqual(sorted([k22[2], k22[0], k22[3], k22[1]]), expected);
  });

  for (const gap of [25, 30, 40, 60]) {
    test(`좁은 간격 ${gap}px: 레인이 서로 다르고 모든 연결의 시작~끝점 안`, () => {
      const edges = k22.map((e) => ({ ...e, to: P(280 + gap, e.to.y) }));
      const shared = computeSharedMidX(edges);
      assert.notEqual(shared.get(1), shared.get(2));
      for (const x of shared.values()) assert.ok(x > 280 && x < 280 + gap - PORT, `x=${x}`);
      for (const e of edges) {
        const path = check(e.from, e.to, { midX: shared.get(e.id) });
        if (path.points.length === 4) assert.equal(path.points[1].x, shared.get(e.id));
      }
    });
  }

  test('단순 분기 1→4·합류 4→1 은 레인 분리 없이 한 값', () => {
    const ys = [100, 250, 400, 550];
    const fan = computeSharedMidX(ys.map((y, i) => edge(i, P(280, 300), P(440, y))));
    const join = computeSharedMidX(ys.map((y, i) => edge(i, P(280, y), P(440, 300))));
    for (const shared of [fan, join]) assert.deepEqual([...shared.values()], [356.5, 356.5, 356.5, 356.5]);
  });

  test('y 구간이 겹치지 않거나 x 가 12px 이상 떨어진 그룹은 그대로', () => {
    const fan = (id, x, y, toX = 440) => [
      edge(id, P(x, y), P(toX, y - 50)),
      edge(id + 1, P(x, y), P(toX, y + 50)),
    ];
    const apart = computeSharedMidX([...fan(1, 280, 100), ...fan(3, 280, 600)]);
    assert.deepEqual([...apart.values()], [356.5, 356.5, 356.5, 356.5]);
    const sideBySide = computeSharedMidX([...fan(1, 280, 100), ...fan(3, 304, 110)]);
    assert.deepEqual([...sideBySide.values()], [356.5, 356.5, 368.5, 368.5]);
  });

  test('D-4: 가장 가까운 출발점 간격이 25px 인 합류도 같은 수직선을 쓴다', () => {
    const to = P(500, 300);
    const edges = [edge(1, P(475, 100), to), edge(2, P(100, 500), to)];
    const shared = computeSharedMidX(edges);
    const xs = edges.map((e) => check(e.from, e.to, { midX: shared.get(e.id) }).points[1].x);
    assert.deepEqual(xs, [484, 484]);
  });
});

describe('computeEdgePath: avoid 우회 (QA D-5)', () => {
  const from = P(280, 160);
  const to = P(840, 160);
  const base = { fromHeight: 120, toHeight: 120 };

  test('정상 방향도 위로 우회, direction 유지, mid 는 우회선 중앙', () => {
    const result = check(from, to, { ...base, avoid: { top: 100, bottom: 220 } });
    assert.equal(result.direction, 'forward');
    assert.deepEqual(result.points.map((p) => p.y), [160, 160, 84, 84, 160, 160]);
    assert.deepEqual(result.points.map((p) => p.x), [280, 296, 296, 817, 817, 833]);
    assert.deepEqual(result.mid, P(556.5, 84));
  });

  test('가로막는 카드가 더 크면 그 범위까지 벗어남', () => {
    assert.equal(check(from, to, { ...base, avoid: { top: 40, bottom: 500 } }).points[2].y, 24);
    assert.equal(check(from, to, { ...base, avoid: { top: 90, bottom: 500 }, clearance: 40 }).points[2].y, 50);
  });

  test('위 우회선이 minY 미만이면 아래로', () => {
    const result = check(from, to, { ...base, avoid: { top: 10, bottom: 230 } });
    assert.equal(result.points[2].y, 246);
  });

  test('midX 는 우회에 영향이 없고, avoid 가 없으면 직선 그대로', () => {
    const avoid = { top: 100, bottom: 220 };
    assert.equal(computeEdgePath(from, to, { ...base, avoid, midX: 400 }).d, computeEdgePath(from, to, { ...base, avoid }).d);
    assert.equal(computeEdgePath(from, to, { ...base, avoid: undefined }).d, 'M 280 160 L 833 160');
  });

  test('좁은 정상 간격에서도 끝단은 수평 오른쪽, avoid 객체 불변', () => {
    const avoid = Object.freeze({ top: 100, bottom: 220 });
    for (const gap of [25, 30, 40]) {
      assert.equal(check(P(280, 160), P(280 + gap, 165), { ...base, avoid }).direction, 'forward');
    }
  });
});

describe('cardWidthFor', () => {
  test('1 → 240, 0.75 → 180, 0.5 → 150(하한)', () => {
    assert.deepEqual([1, 0.75, 0.5].map(cardWidthFor), [240, 180, 150]);
    assert.equal(cardWidthFor(0.1), 150);
  });
});
