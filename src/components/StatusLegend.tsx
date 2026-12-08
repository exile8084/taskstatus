import { PART_STATUSES } from '../partStatus';
import { PHRASES } from '../phrases';
import { STATUS_PART } from '../ui';
import { StatusBulb } from './StatusBulb';

/** 전구 4색 + 파트 배경 4색 범례 (PART_STATUSES 순서) */
export function StatusLegend() {
  return (
    <div
      className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600"
      aria-label={PHRASES.status.legendTitle}
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="font-medium text-slate-700">{PHRASES.status.legendBulb}</span>
        {PART_STATUSES.map((status) => (
          <span key={status} className="inline-flex items-center gap-1">
            <StatusBulb status={status} />
            {PHRASES.status[status]}
          </span>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="font-medium text-slate-700">{PHRASES.status.legendPart}</span>
        {PART_STATUSES.map((status) => (
          <span key={status} className="inline-flex items-center gap-1">
            <span className={`inline-block size-3 rounded-sm border ${STATUS_PART[status]}`} aria-hidden="true" />
            {PHRASES.status[status]}
          </span>
        ))}
      </div>
    </div>
  );
}
