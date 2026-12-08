// 파트 상태 집계·흐름 순환 판정 공통 순수 함수.
// 외부 import 없는 순수 ESM — 브라우저(Vite 번들)와 Node 테스트(node --test)에서 그대로 사용한다.

/** @typedef {'not_started' | 'in_progress' | 'paused' | 'done'} PartTeamStatus */

/** 상태 4종(범례 표시 순서 고정). */
export const PART_STATUSES = Object.freeze(/** @type {const} */ (['not_started', 'in_progress', 'paused', 'done']));

/**
 * 값이 4종 상태 문자열인지 판정.
 * @param {unknown} value
 * @returns {value is PartTeamStatus}
 */
export function isPartTeamStatus(value) {
  return typeof value === 'string' && PART_STATUSES.indexOf(/** @type {any} */ (value)) !== -1;
}

/**
 * 파트에 배정된 팀 상태 목록 → 파트 카드 배경 상태.
 * 1) 빈 배열 또는 전부 not_started → 'not_started'
 * 2) 전부 done → 'done'
 * 3) 전부 paused → 'paused'
 * 4) 그 외 모든 경우 → 'in_progress'
 * 입력 배열을 변경하지 않는다.
 * @param {readonly PartTeamStatus[]} statuses
 * @returns {PartTeamStatus}
 */
export function aggregatePartStatus(statuses) {
  if (statuses.length === 0) return 'not_started';
  const every = (/** @type {PartTeamStatus} */ status) => statuses.every((item) => item === status);
  if (every('not_started')) return 'not_started';
  if (every('done')) return 'done';
  if (every('paused')) return 'paused';
  return 'in_progress';
}

/**
 * from→to 엣지를 추가하면 자기참조 또는 순환이 생기는지 판정.
 * fromPartId === toPartId 이면 true. 아니면 기존 edges에서 toPartId로부터 BFS로 fromPartId에 도달 가능하면 true.
 * @param {readonly { from_part_id: number; to_part_id: number }[]} edges
 * @param {number} fromPartId
 * @param {number} toPartId
 * @returns {boolean}
 */
export function wouldCreateCycle(edges, fromPartId, toPartId) {
  if (fromPartId === toPartId) return true;
  /** @type {Map<number, number[]>} */
  const adjacency = new Map();
  for (const edge of edges) {
    const list = adjacency.get(edge.from_part_id);
    if (list) list.push(edge.to_part_id);
    else adjacency.set(edge.from_part_id, [edge.to_part_id]);
  }
  const visited = new Set([toPartId]);
  const queue = [toPartId];
  for (let head = 0; head < queue.length; head++) {
    const next = adjacency.get(queue[head]);
    if (!next) continue;
    for (const id of next) {
      if (id === fromPartId) return true;
      if (!visited.has(id)) {
        visited.add(id);
        queue.push(id);
      }
    }
  }
  return false;
}
