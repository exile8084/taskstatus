import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api, errorMessage } from '../api';
import { PHRASES } from '../phrases';
import type { DepartmentBrief, UserDetail, UserSummary } from '../types';
import { digitsOnly, ui } from '../ui';
import { HammerButton } from './HammerButton';
import { LoadState } from './LoadState';

export function LoginView({ onLogin }: { onLogin: (user: UserDetail) => void }) {
  const [data, setData] = useState<{ departments: DepartmentBrief[]; users: UserSummary[] } | null>(null);
  const [loadError, setLoadError] = useState('');
  const [selected, setSelected] = useState<UserSummary | null>(null);
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoadError('');
    try {
      setData(await api.loginUsers());
    } catch (caught) {
      setLoadError(errorMessage(caught));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const choose = (user: UserSummary | null) => {
    setSelected(user);
    setPin('');
    setError('');
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!selected || !pin || busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await api.login(selected.id, pin);
      onLogin(result.user);
    } catch (caught) {
      setError(errorMessage(caught));
      setPin('');
      setBusy(false);
    }
  };

  return (
    <main className="mx-auto w-full max-w-md px-3 py-8">
      <div className="mb-4 flex items-center justify-center gap-1">
        <h1 className="text-2xl font-bold">{PHRASES.appName}</h1>
        <HammerButton slot="header" />
      </div>
      <section className={ui.card}>
        <h2 className="mb-3 text-base font-semibold">{PHRASES.login.title}</h2>
        {!data ? (
          <LoadState error={loadError} onRetry={load} />
        ) : selected ? (
          <form className="flex flex-col gap-3" onSubmit={submit}>
            <p className="min-w-0 break-words">
              <strong>{selected.name}</strong> <span className="text-sm text-slate-500">{selected.department_name}</span>
            </p>
            <input type="text" name="username" autoComplete="username" value={selected.name} readOnly hidden />
            <label className={ui.label}>
              {PHRASES.login.pinLabel}
              <input
                className={ui.input}
                type="password"
                inputMode="numeric"
                maxLength={6}
                autoComplete="current-password"
                value={pin}
                onChange={(e) => setPin(digitsOnly(e.target.value))}
                autoFocus
              />
            </label>
            {error && (
              <p className={ui.error} role="alert">
                {error}
              </p>
            )}
            <button type="submit" className={ui.primary} disabled={busy || !pin}>
              {PHRASES.login.submit}
            </button>
            <button type="button" className={ui.secondary} onClick={() => choose(null)}>
              {PHRASES.login.back}
            </button>
          </form>
        ) : data.users.length === 0 ? (
          <p className="text-sm text-slate-500">{PHRASES.login.noUsers}</p>
        ) : (
          <div className="flex flex-col gap-3">
            <p className="text-sm text-slate-600">{PHRASES.login.chooseName}</p>
            {data.departments.map((department) => {
              const users = data.users.filter((user) => user.department_id === department.id);
              if (users.length === 0) return null;
              return (
                <div key={department.id}>
                  <h3 className="mb-1 break-words text-sm font-semibold text-slate-500">{department.name}</h3>
                  <div className="flex flex-wrap gap-2">
                    {users.map((user) => (
                      <button
                        key={user.id}
                        type="button"
                        className={`${ui.secondary} max-w-full`}
                        onClick={() => choose(user)}
                      >
                        <span className="truncate">{user.name}</span>
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </main>
  );
}
