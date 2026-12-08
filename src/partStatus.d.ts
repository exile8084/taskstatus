export type PartTeamStatus = 'not_started' | 'in_progress' | 'paused' | 'done';

/** 상태 4종(범례 표시 순서 고정). */
export declare const PART_STATUSES: readonly ['not_started', 'in_progress', 'paused', 'done'];

/** 값이 4종 상태 문자열인지 판정. */
export declare function isPartTeamStatus(value: unknown): value is PartTeamStatus;

/**
 * 파트에 배정된 팀 상태 목록 → 파트 카드 배경 상태.
 * 1) 빈 배열 또는 전부 not_started → 'not_started'
 * 2) 전부 done → 'done'
 * 3) 전부 paused → 'paused'
 * 4) 그 외 모든 경우 → 'in_progress'
 * 입력 배열을 변경하지 않는다.
 */
export declare function aggregatePartStatus(statuses: readonly PartTeamStatus[]): PartTeamStatus;

/**
 * from→to 엣지를 추가하면 자기참조 또는 순환이 생기는지 판정.
 * fromPartId === toPartId 이면 true. 아니면 기존 edges에서 toPartId로부터 BFS로 fromPartId에 도달 가능하면 true.
 */
export declare function wouldCreateCycle(
  edges: readonly { from_part_id: number; to_part_id: number }[],
  fromPartId: number,
  toPartId: number,
): boolean;
