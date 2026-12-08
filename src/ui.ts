import type { PartTeamStatus } from './partStatus';

/** 공통 Tailwind 클래스 묶음 */
const button =
  'inline-flex min-h-9 items-center justify-center gap-1 rounded-md px-3 py-1.5 text-sm font-medium disabled:opacity-50';

export const ui = {
  primary: `${button} bg-blue-600 text-white hover:bg-blue-700`,
  secondary: `${button} border border-slate-300 bg-white text-slate-700 hover:bg-slate-50`,
  danger: `${button} bg-red-600 text-white hover:bg-red-700`,
  // 글자색은 사용하는 쪽에서 덮어쓸 수 있도록 부모 색을 상속
  iconBase: 'inline-flex size-8 shrink-0 items-center justify-center rounded-md hover:bg-slate-100 disabled:opacity-50',
  icon: 'inline-flex size-8 shrink-0 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-800 disabled:opacity-50',
  input: 'w-full min-w-0 rounded-md border border-slate-300 bg-white px-3 py-2 text-base',
  label: 'flex flex-col gap-1 text-sm font-medium text-slate-700',
  card: 'min-w-0 rounded-lg border border-slate-200 bg-white p-3 shadow-sm',
  error: 'rounded-md bg-red-50 px-3 py-2 text-sm text-red-700',
  tab: 'shrink-0 rounded-full border px-3 py-1.5 text-sm font-medium',
  tabActive: 'border-blue-600 bg-blue-600 text-white',
  tabIdle: 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50',
};

/** 상태별 전구 색 (not_started 는 꺼짐) */
export const STATUS_BULB: Record<PartTeamStatus, string> = {
  not_started: 'bg-gray-300',
  in_progress: 'bg-blue-500',
  paused: 'bg-amber-500',
  done: 'bg-green-500',
};

/** 집계 상태별 파트 카드 배경·테두리 */
export const STATUS_PART: Record<PartTeamStatus, string> = {
  not_started: 'bg-gray-50 border-gray-300',
  in_progress: 'bg-blue-50 border-blue-300',
  paused: 'bg-amber-50 border-amber-300',
  done: 'bg-green-50 border-green-300',
};

export const PIN_PATTERN = /^[0-9]{4,6}$/;

export const digitsOnly = (value: string) => value.replace(/[^0-9]/g, '').slice(0, 6);
