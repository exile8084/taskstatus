import { useDraggable } from '@dnd-kit/core';
import { useState } from 'react';
import { PHRASES } from '../phrases';
import type { Department, UserSummary } from '../types';
import { ui } from '../ui';

type Props = {
  departments: Department[];
  users: UserSummary[];
  teamCounts: Map<number, number>;
  canEdit: boolean;
  selectedUserId: number | null;
  onSelect: (userId: number | null) => void;
};

export function MemberPool({ departments, users, teamCounts, canEdit, selectedUserId, onSelect }: Props) {
  const [filter, setFilter] = useState(0);
  const departmentId = departments.some((d) => d.id === filter) ? filter : 0;
  const visible = departmentId ? users.filter((user) => user.department_id === departmentId) : users;

  return (
    <aside className={`${ui.card} flex flex-col gap-2`}>
      <h2 className="font-semibold">{PHRASES.board.poolTitle}</h2>
      <select
        className={ui.input}
        aria-label={PHRASES.board.poolFilter}
        value={departmentId}
        onChange={(e) => setFilter(Number(e.target.value))}
      >
        <option value={0}>{PHRASES.common.allDepartments}</option>
        {departments.map((department) => (
          <option key={department.id} value={department.id}>
            {department.name}
          </option>
        ))}
      </select>
      {canEdit && <p className="text-xs text-slate-500">{PHRASES.board.poolHint}</p>}
      {visible.length === 0 && <p className="text-sm text-slate-500">{PHRASES.board.poolEmpty}</p>}
      <ul className="flex max-h-44 flex-wrap content-start gap-2 overflow-y-auto p-1 lg:max-h-[60dvh]">
        {visible.map((user) => (
          <li key={user.id} className="min-w-0 max-w-full">
            <PoolChip
              user={user}
              teamCount={teamCounts.get(user.id) ?? 0}
              canEdit={canEdit}
              selected={selectedUserId === user.id}
              onToggle={() => onSelect(selectedUserId === user.id ? null : user.id)}
            />
          </li>
        ))}
      </ul>
    </aside>
  );
}

type ChipProps = {
  user: UserSummary;
  teamCount: number;
  canEdit: boolean;
  selected: boolean;
  onToggle: () => void;
};

function PoolChip({ user, teamCount, canEdit, selected, onToggle }: ChipProps) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `pool-user-${user.id}`,
    data: { userId: user.id },
    disabled: !canEdit,
    attributes: { roleDescription: PHRASES.dnd.roleDescription },
  });

  const content = (
    <>
      <span className="truncate">{user.name}</span>
      {teamCount > 0 && (
        <span
          className="shrink-0 rounded-full bg-slate-200 px-1.5 text-xs text-slate-700"
          title={PHRASES.board.teamCount(teamCount)}
        >
          {teamCount}
        </span>
      )}
    </>
  );
  const shape = 'flex max-w-full items-center gap-1 rounded-full border px-3 py-1.5 text-sm';

  if (!canEdit) {
    return (
      <span className={`${shape} border-slate-200 bg-slate-50`} title={user.department_name}>
        {content}
      </span>
    );
  }

  return (
    <button
      ref={setNodeRef}
      type="button"
      {...attributes}
      {...listeners}
      aria-pressed={selected}
      title={user.department_name}
      onClick={onToggle}
      className={`${shape} touch-manipulation select-none [-webkit-touch-callout:none] ${
        selected ? 'border-blue-600 bg-blue-100 ring-2 ring-blue-500' : 'border-slate-300 bg-white'
      } ${isDragging ? 'opacity-40' : ''}`}
    >
      {content}
    </button>
  );
}
