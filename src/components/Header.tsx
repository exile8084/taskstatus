import { PHRASES } from '../phrases';
import type { UserDetail } from '../types';
import { ui } from '../ui';
import { HammerButton } from './HammerButton';

export type View = 'projects' | 'board' | 'admin';

type Props = {
  user: UserDetail;
  view: View;
  onViewChange: (view: View) => void;
  onChangePin: () => void;
  onLogout: () => void;
};

export function Header({ user, view, onViewChange, onChangePin, onLogout }: Props) {
  const views: View[] = user.is_admin ? ['projects', 'board', 'admin'] : ['projects', 'board'];
  return (
    <header className="border-b border-slate-200 bg-white">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2">
        <div className="flex items-center gap-1">
          <h1 className="text-lg font-bold">{PHRASES.appName}</h1>
          <HammerButton slot="header" />
        </div>
        <nav className="flex min-w-0 max-w-full gap-2 overflow-x-auto" aria-label={PHRASES.header.navLabel}>
          {views.map((item) => (
            <button
              key={item}
              type="button"
              className={`${ui.tab} ${view === item ? ui.tabActive : ui.tabIdle}`}
              aria-current={view === item ? 'page' : undefined}
              onClick={() => onViewChange(item)}
            >
              {PHRASES.header[item]}
            </button>
          ))}
        </nav>
        <div className="ml-auto flex min-w-0 max-w-full flex-wrap items-center justify-end gap-2">
          <span className="min-w-0 max-w-48 truncate text-sm text-slate-600">
            <strong className="text-slate-900">{user.name}</strong> · {user.department_name}
          </span>
          <button type="button" className={ui.secondary} onClick={onChangePin}>
            {PHRASES.header.changePin}
          </button>
          <button type="button" className={ui.secondary} onClick={onLogout}>
            {PHRASES.header.logout}
          </button>
        </div>
      </div>
    </header>
  );
}
