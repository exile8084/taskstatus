import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiRequestError, errorMessage } from '../api';
import { PHRASES } from '../phrases';
import type { Department, UserDetail } from '../types';
import { ui } from '../ui';
import { DepartmentAdmin } from './DepartmentAdmin';
import { LoadState } from './LoadState';
import { PermissionMatrix } from './PermissionMatrix';
import { useToast } from './Toast';
import { UserAdmin } from './UserAdmin';

const TABS = ['departments', 'users', 'permissions'] as const;

type Props = {
  currentUserId: number;
  /** 본인 정보(이름·부서·권한)가 바뀌었을 수 있을 때 호출 */
  onSelfChanged: () => void;
};

export function AdminView({ currentUserId, onSelfChanged }: Props) {
  const toast = useToast();
  const [tab, setTab] = useState<(typeof TABS)[number]>('departments');
  const [departments, setDepartments] = useState<Department[]>([]);
  const [users, setUsers] = useState<UserDetail[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const sequence = useRef(0);

  const reload = useCallback(async () => {
    const current = ++sequence.current;
    try {
      const result = await api.adminUsers();
      if (current !== sequence.current) return;
      setDepartments(result.departments);
      setUsers(result.users);
      setLoadError('');
    } catch (caught) {
      if (current !== sequence.current) return;
      // 관리자 권한이 해제된 경우: 오류를 띄우지 않고 내 정보를 갱신해 팀 보드로 전환
      if (caught instanceof ApiRequestError && caught.code === 'forbidden') {
        onSelfChanged();
        return;
      }
      setLoadError(errorMessage(caught));
      toast(errorMessage(caught), 'error');
    }
  }, [toast, onSelfChanged]);

  useEffect(() => {
    void reload();
  }, [reload]);

  /** 변경 요청 후 성공·실패와 관계없이 최신 목록을 다시 읽는다. */
  const mutate = useCallback(
    async (task: () => Promise<unknown>) => {
      try {
        await task();
        onSelfChanged();
      } finally {
        await reload();
      }
    },
    [reload, onSelfChanged],
  );

  if (!users) return <LoadState error={loadError} onRetry={reload} />;

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex gap-2 overflow-x-auto" role="group" aria-label={PHRASES.admin.tabsLabel}>
        {TABS.map((item) => (
          <button
            key={item}
            type="button"
            className={`${ui.tab} ${tab === item ? ui.tabActive : ui.tabIdle}`}
            aria-pressed={tab === item}
            onClick={() => setTab(item)}
          >
            {PHRASES.admin.tabs[item]}
          </button>
        ))}
      </div>
      {tab === 'departments' && <DepartmentAdmin departments={departments} mutate={mutate} />}
      {tab === 'users' && (
        <UserAdmin departments={departments} users={users} currentUserId={currentUserId} mutate={mutate} />
      )}
      {tab === 'permissions' && (
        <PermissionMatrix
          users={users}
          onUserFlag={(userId, key, value) => {
            setUsers((list) => list && list.map((u) => (u.id === userId ? { ...u, [key]: value } : u)));
            if (userId === currentUserId) onSelfChanged();
          }}
          onError={reload}
        />
      )}
    </div>
  );
}
