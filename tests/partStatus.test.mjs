// 공통 순수 함수 src/partStatus.js 단위 테스트 (01_PLAN 1.5, 02_TASKS 3·7.4-5).

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { aggregatePartStatus, isPartTeamStatus, PART_STATUSES, wouldCreateCycle } from '../src/partStatus.js';
import { PART_STATUSES as CONTRACT_STATUSES } from './helpers/contract.mjs';

const NS = 'not_started';
const IP = 'in_progress';
const PA = 'paused';
const DO = 'done';

/** 길이 length 의 모든 상태 나열(중복 허용·순서 구분) */
function sequences(length) {
  if (length === 0) return [[]];
  return sequences(length - 1).flatMap((head) => CONTRACT_STATUSES.map((status) => [...head, status]));
}

describe('PART_STATUSES / isPartTeamStatus', () => {
  test('상태 4종과 범례 순서', () => {
    assert.deepEqual([...PART_STATUSES], CONTRACT_STATUSES);
  });

  test('4종만 true', () => {
    for (const status of CONTRACT_STATUSES) assert.equal(isPartTeamStatus(status), true, status);
    for (const bad of ['', 'Done', 'DONE', ' done', 'pause', null, undefined, 0, 1, true, {}, ['done'], 'toString']) {
      assert.equal(isPartTeamStatus(bad), false, String(bad));
    }
  });
});

describe('aggregatePartStatus', () => {
  const cases = [
    ['0팀', [], NS],
    ['1팀 진행전', [NS], NS],
    ['전원 진행전', [NS, NS, NS], NS],
    ['1팀 완료', [DO], DO],
    ['전원 완료', [DO, DO, DO], DO],
    ['1팀 일시중지', [PA], PA],
    ['전원 일시중지', [PA, PA, PA], PA],
    ['1팀 진행중', [IP], IP],
    ['진행중+진행전', [NS, IP], IP],
    ['진행중+완료', [DO, IP], IP],
    ['진행중+일시중지', [PA, IP], IP],
    ['완료+진행전', [DO, NS], IP],
    ['완료+일시중지', [DO, PA], IP],
    ['일시중지+진행전', [PA, NS], IP],
    ['완료+일시중지+진행전', [DO, PA, NS], IP],
    ['4종 모두', [NS, IP, PA, DO], IP],
  ];
  for (const [name, input, expected] of cases) {
    test(`${name} → ${expected}`, () => {
      assert.equal(aggregatePartStatus(input), expected);
    });
  }

  test('길이 1~4 의 모든 조합(340개)이 규칙 4개를 따른다', () => {
    let count = 0;
    for (let length = 1; length <= 4; length += 1) {
      for (const input of sequences(length)) {
        const kinds = new Set(input);
        // 한 종류만 있으면 그 상태(진행중 포함), 두 종류 이상이면 진행중
        const expected = kinds.size === 1 ? input[0] : IP;
        assert.equal(aggregatePartStatus(input), expected, input.join(','));
        count += 1;
      }
    }
    assert.equal(count, 340);
  });

  test('입력 배열을 변경하지 않고, 동결 배열도 받는다', () => {
    const input = [DO, NS, PA];
    const copy = [...input];
    aggregatePartStatus(input);
    assert.deepEqual(input, copy);
    assert.equal(aggregatePartStatus(Object.freeze([DO, DO])), DO);
  });
});

describe('wouldCreateCycle', () => {
  const edge = (from, to) => ({ from_part_id: from, to_part_id: to });
  // 1→2, 1→3 (분기), 2→4, 3→4 (병합)
  const diamond = Object.freeze([edge(1, 2), edge(1, 3), edge(2, 4), edge(3, 4)]);

  test('자기참조는 엣지가 없어도 true', () => {
    assert.equal(wouldCreateCycle([], 1, 1), true);
    assert.equal(wouldCreateCycle(diamond, 4, 4), true);
  });

  test('분기·병합·건너뛰기 연결은 false', () => {
    assert.equal(wouldCreateCycle([], 1, 2), false);
    assert.equal(wouldCreateCycle([edge(1, 2)], 1, 3), false);
    assert.equal(wouldCreateCycle([edge(1, 2), edge(1, 3), edge(2, 4)], 3, 4), false);
    assert.equal(wouldCreateCycle(diamond, 1, 4), false);
    assert.equal(wouldCreateCycle(diamond, 2, 3), false);
    assert.equal(wouldCreateCycle(diamond, 5, 1), false);
  });

  test('2단계·3단계 순환은 true', () => {
    assert.equal(wouldCreateCycle([edge(1, 2)], 2, 1), true);
    assert.equal(wouldCreateCycle([edge(1, 2), edge(2, 3)], 3, 1), true);
    assert.equal(wouldCreateCycle(diamond, 4, 1), true);
    assert.equal(wouldCreateCycle(diamond, 2, 1), true);
    assert.equal(wouldCreateCycle(diamond, 4, 3), true);
  });

  test('이미 있는 엣지의 재추가는 순환이 아니다', () => {
    for (const e of diamond) assert.equal(wouldCreateCycle(diamond, e.from_part_id, e.to_part_id), false);
  });

  test('긴 사슬(5000)에서도 판정하고, 기존에 순환이 있어도 종료한다', () => {
    const chain = Array.from({ length: 5000 }, (_, i) => edge(i + 1, i + 2));
    assert.equal(wouldCreateCycle(chain, 5001, 1), true);
    assert.equal(wouldCreateCycle(chain, 1, 5001), false);
    assert.equal(wouldCreateCycle([edge(1, 2), edge(2, 1)], 3, 1), false);
  });
});
