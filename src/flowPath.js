// 작업 흐름 다이어그램의 직교 라운드 연결선 계산 순수 함수. 좌표는 모두 화면 px.
// 외부 import 없는 순수 ESM — 브라우저(Vite 번들)와 Node 테스트(node --test)에서 그대로 사용한다.

/** @typedef {{ x: number; y: number }} Point */

const DEFAULT_MARGIN = 24;
const DEFAULT_PORT_RADIUS = 7;
/** 범위를 벗어난 지정 midX 를 되돌릴 때, 그리고 레인을 나눌 때 양 끝에 남기는 수평 길이 */
const MIN_LEG = 10;
/** 겹치는 그룹 수직선 사이의 최대 간격 */
const LANE_GAP = 12;

const BASE_CARD_WIDTH = 240;
const MIN_CARD_WIDTH = 150;

/**
 * 배율별 파트 카드 폭: 1 → 240, 0.75 → 180, 0.5 → 150.
 * @param {number} zoom
 * @returns {number}
 */
export function cardWidthFor(zoom) {
  return Math.max(MIN_CARD_WIDTH, Math.round(BASE_CARD_WIDTH * zoom));
}

/** 정상(왼→오) 방향 여부. 끝 구간이 뒤로 가지 않도록 여유폭은 포트 반지름 이상으로 본다. */
const isForward = (from, to, margin, portRadius) => to.x > from.x + Math.max(margin, portRadius);

/**
 * 직교 꼭짓점 목록 → 코너를 Q 로 둥글린 path 문자열.
 * 반지름은 코너 양쪽 구간 길이의 절반을 넘지 않는다.
 * @param {Point[]} points
 * @param {number} cornerRadius
 */
function roundedPath(points, cornerRadius) {
  let d = `M ${points[0].x} ${points[0].y}`;
  for (let i = 1; i < points.length - 1; i += 1) {
    const prev = points[i - 1];
    const corner = points[i];
    const next = points[i + 1];
    const before = Math.hypot(corner.x - prev.x, corner.y - prev.y);
    const after = Math.hypot(next.x - corner.x, next.y - corner.y);
    const r = Math.min(cornerRadius, before / 2, after / 2);
    if (!(r > 0)) {
      d += ` L ${corner.x} ${corner.y}`;
      continue;
    }
    const enterX = corner.x - ((corner.x - prev.x) / before) * r;
    const enterY = corner.y - ((corner.y - prev.y) / before) * r;
    const leaveX = corner.x + ((next.x - corner.x) / after) * r;
    const leaveY = corner.y + ((next.y - corner.y) / after) * r;
    d += ` L ${enterX} ${enterY} Q ${corner.x} ${corner.y} ${leaveX} ${leaveY}`;
  }
  const last = points[points.length - 1];
  return `${d} L ${last.x} ${last.y}`;
}

/**
 * 출력 포트 중심(from) → 입력 포트 중심(to) 연결선. 끝점은 입력 포트 원의 왼쪽 경계이고,
 * 마지막 구간은 항상 수평 오른쪽 진입이다. 입력은 변경하지 않는다.
 * @param {Point} from
 * @param {Point} to
 * @param {import('./flowPath').EdgePathOptions} [options]
 * @returns {import('./flowPath').EdgePath}
 */
export function computeEdgePath(from, to, options = {}) {
  const {
    margin = DEFAULT_MARGIN,
    portRadius = DEFAULT_PORT_RADIUS,
    cornerRadius = 10,
    stub = 16,
    clearance = 16,
    fromHeight = 0,
    toHeight = 0,
    midX,
    minY = 4,
    avoid,
  } = options;
  const start = { x: from.x, y: from.y };
  const end = { x: to.x - portRadius, y: to.y };
  const forward = isForward(from, to, margin, portRadius);

  if (forward && !avoid) {
    if (start.y === end.y) {
      const points = [start, end];
      return { d: roundedPath(points, cornerRadius), mid: { x: (start.x + end.x) / 2, y: start.y }, points, direction: 'forward' };
    }
    let x = (start.x + end.x) / 2;
    if (midX !== undefined && Number.isFinite(midX)) {
      // 시작~끝점 안의 값은 그대로 써야 길이가 다른 연결들이 같은 수직선을 공유한다.
      const inset = Math.min(MIN_LEG, (end.x - start.x) / 2);
      if (midX <= start.x) x = start.x + inset;
      else if (midX >= end.x) x = end.x - inset;
      else x = midX;
    }
    const points = [start, { x, y: start.y }, { x, y: end.y }, end];
    return { d: roundedPath(points, cornerRadius), mid: { x, y: (start.y + end.y) / 2 }, points, direction: 'forward' };
  }

  // 역방향·겹침, 또는 가로막는 범위(avoid)가 있는 연결: 두 카드와 그 범위의 위 또는 아래로 우회
  const above = Math.min(from.y - fromHeight / 2, to.y - toHeight / 2, avoid ? avoid.top : Infinity) - clearance;
  const below = Math.max(from.y + fromHeight / 2, to.y + toHeight / 2, avoid ? avoid.bottom : -Infinity) + clearance;
  const aboveLength = from.y - above + (to.y - above);
  const belowLength = below - from.y + (below - to.y);
  const routeY = above >= minY && aboveLength <= belowLength ? above : below;
  const outX = start.x + stub;
  const inX = end.x - stub;
  const points = [start, { x: outX, y: start.y }, { x: outX, y: routeY }, { x: inX, y: routeY }, { x: inX, y: end.y }, end];
  const direction = forward ? 'forward' : 'backward';
  return { d: roundedPath(points, cornerRadius), mid: { x: (outX + inX) / 2, y: routeY }, points, direction };
}

/**
 * x 가 가깝고 y 구간이 겹치는 서로 다른 그룹의 수직선을 레인으로 벌린다. 각 그룹의 x 를 직접 바꾼다.
 * lo·hi 는 그룹의 모든 연결이 쓸 수 있는 x 범위(가장 오른쪽 출발점 ~ 가장 왼쪽 끝점).
 * 공통 범위가 없으면 벌리지 않는다.
 * @param {{ x: number; lo: number; hi: number; top: number; bottom: number; anchorY: number }[]} groups
 */
function spreadLanes(groups) {
  // 수직 구간이 없는 그룹(모두 직선)은 제외. 입력 순서와 무관하게 정렬한다.
  const pending = groups
    .filter((group) => group.bottom > group.top)
    .sort((a, b) => a.x - b.x || a.top - b.top || a.bottom - b.bottom || a.anchorY - b.anchorY);
  const collides = (a, b) => Math.abs(a.x - b.x) < LANE_GAP && Math.min(a.bottom, b.bottom) > Math.max(a.top, b.top);
  const clusters = [];
  while (pending.length > 0) {
    const cluster = [pending.shift()];
    for (let i = 0; i < cluster.length; i += 1) {
      for (let j = pending.length - 1; j >= 0; j -= 1) {
        if (collides(cluster[i], pending[j])) cluster.push(...pending.splice(j, 1));
      }
    }
    if (cluster.length > 1) clusters.push(cluster);
  }

  for (const cluster of clusters) {
    cluster.sort((a, b) => a.x - b.x || a.anchorY - b.anchorY || a.top - b.top);
    const lo = Math.max(...cluster.map((group) => group.lo));
    const hi = Math.min(...cluster.map((group) => group.hi));
    const pad = Math.min(MIN_LEG, (hi - lo) / 4);
    const room = hi - lo - pad * 2;
    if (!(room > 0)) continue;
    const gap = Math.min(LANE_GAP, room / (cluster.length - 1));
    const half = (gap * (cluster.length - 1)) / 2;
    const average = cluster.reduce((sum, group) => sum + group.x, 0) / cluster.length;
    const center = Math.min(hi - pad - half, Math.max(lo + pad + half, average));
    cluster.forEach((group, index) => {
      group.x = center - half + gap * index;
    });
  }
}

/**
 * 분기(1→N)·합류(N→1) 그룹이 함께 쓰는 수직선 x. 정상 방향 엣지만 대상이며 합류가 우선한다.
 * 그룹에 속하지 않는 엣지는 결과에 넣지 않는다.
 * 서로 다른 그룹의 수직선이 겹치면 레인을 나눈다.
 * @param {readonly { id: number; from: Point; to: Point }[]} edges
 * @param {{ margin?: number; portRadius?: number }} [options]
 * @returns {Map<number, number>}
 */
export function computeSharedMidX(edges, options = {}) {
  const { margin = DEFAULT_MARGIN, portRadius = DEFAULT_PORT_RADIUS } = options;
  const forward = edges.filter((edge) => isForward(edge.from, edge.to, margin, portRadius));
  const groupBy = (pointOf) => {
    const groups = new Map();
    for (const edge of forward) {
      const point = pointOf(edge);
      const key = `${point.x},${point.y}`;
      const group = groups.get(key);
      if (group) group.push(edge);
      else groups.set(key, [edge]);
    }
    return [...groups.values()].filter((group) => group.length > 1);
  };

  const claimed = new Set();
  const groups = [];
  /** members: 이 수직선을 쓰는 연결, lo·hi: 기본 x 를 정하는 범위 */
  const addGroup = (members, lo, hi, anchorY) => {
    if (members.length === 0) return;
    for (const edge of members) claimed.add(edge.id);
    const ys = members.filter((edge) => edge.from.y !== edge.to.y).flatMap((edge) => [edge.from.y, edge.to.y]);
    groups.push({
      ids: members.map((edge) => edge.id),
      x: (lo + hi) / 2,
      lo: Math.max(...members.map((edge) => edge.from.x)),
      hi: Math.min(...members.map((edge) => edge.to.x - portRadius)),
      top: Math.min(...ys),
      bottom: Math.max(...ys),
      anchorY,
    });
  };

  for (const group of groupBy((edge) => edge.to)) {
    addGroup(group, Math.max(...group.map((edge) => edge.from.x)), group[0].to.x - portRadius, group[0].to.y);
  }
  for (const group of groupBy((edge) => edge.from)) {
    const members = group.filter((edge) => !claimed.has(edge.id));
    addGroup(members, group[0].from.x, Math.min(...group.map((edge) => edge.to.x)) - portRadius, group[0].from.y);
  }
  spreadLanes(groups);

  const shared = new Map();
  for (const group of groups) for (const id of group.ids) shared.set(id, group.x);
  return shared;
}
