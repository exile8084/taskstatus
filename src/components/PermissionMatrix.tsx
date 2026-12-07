import { useState } from 'react';
import { api, errorMessage } from '../api';
import { PERMISSION_KEYS, type PermissionKey } from '../permissions';
import { PHRASES } from '../phrases';
import type { UserDetail } from '../types';
import { useToast } from './Toast';

type Props = {
  users: UserDetail[];
  onUserFlag: (userId: number, key: PermissionKey, value: boolean) => void;
  onError: () => void;
};

export function PermissionMatrix({ users, onUserFlag, onError }: Props) {
  const text = PHRASES.admin.permissions;
  const toast = useToast();
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());

  const toggle = async (user: UserDetail, key: PermissionKey, value: boolean) => {
    const cell = `${user.id}:${key}`;
    setPending((set) => new Set(set).add(cell));
    try {
      const result = await api.userUpdate(user.id, { [key]: value });
      // 동시에 바꾼 다른 칸을 덮어쓰지 않도록 해당 플래그만 반영
      onUserFlag(user.id, key, result.user[key]);
    } catch (caught) {
      toast(errorMessage(caught), 'error');
      onError();
    } finally {
      setPending((set) => {
        const next = new Set(set);
        next.delete(cell);
        return next;
      });
    }
  };

  return (
    <section className="flex min-w-0 flex-col gap-2">
      <p className="text-sm text-slate-500">{text.hint}</p>
      <div className="max-w-full overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50">
              <th scope="col" className="sticky left-0 bg-slate-50 px-3 py-2 text-left">
                {text.user}
              </th>
              {PERMISSION_KEYS.map((key) => (
                <th key={key} scope="col" className="whitespace-nowrap px-2 py-2 text-center">
                  {text.labels[key]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {users.map((user) => (
              <tr key={user.id} className="border-b border-slate-100 last:border-0">
                <th scope="row" className="sticky left-0 bg-white px-3 py-2 text-left font-medium">
                  <span className="block w-24 truncate sm:w-40">{user.name}</span>
                  <span className="block w-24 truncate text-xs font-normal text-slate-500 sm:w-40">
                    {user.is_admin ? PHRASES.admin.users.adminBadge : user.department_name}
                  </span>
                </th>
                {PERMISSION_KEYS.map((key) => (
                  <td key={key} className="px-2 py-2 text-center">
                    <input
                      type="checkbox"
                      className="size-5 align-middle"
                      aria-label={text.cellLabel(user.name, text.labels[key])}
                      checked={user.is_admin || user[key]}
                      disabled={user.is_admin || pending.has(`${user.id}:${key}`)}
                      onChange={(e) => void toggle(user, key, e.target.checked)}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
