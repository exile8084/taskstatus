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

export const PIN_PATTERN = /^[0-9]{4,6}$/;

export const digitsOnly = (value: string) => value.replace(/[^0-9]/g, '').slice(0, 6);
