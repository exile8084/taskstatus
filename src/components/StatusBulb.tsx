import type { PartTeamStatus } from '../partStatus';
import { PHRASES } from '../phrases';
import { STATUS_BULB } from '../ui';

/** 팀 상태 전구. not_started 는 꺼진 회색 전구. */
export function StatusBulb({ status, className = 'size-3' }: { status: PartTeamStatus; className?: string }) {
  const lit = status !== 'not_started';
  return (
    <span
      className={`inline-block shrink-0 rounded-full ${className} ${STATUS_BULB[status]} ${
        lit ? 'shadow-[0_0_4px_1px_rgba(0,0,0,0.15)]' : 'ring-1 ring-inset ring-gray-400'
      }`}
      title={PHRASES.status[status]}
      aria-hidden="true"
    />
  );
}
