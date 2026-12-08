import { useDraggable, useDroppable } from '@dnd-kit/core';
import { useState } from 'react';
import { PHRASES } from '../phrases';
import type { DepartmentBrief, TeamBrief } from '../types';
import { ui } from '../ui';
import { CrownIcon } from './icons';

/** 클릭(탭) 보조 UX 선택 상태: 풀의 팀 또는 파트 위 칩 */
export type TeamSelection = { kind: 'pool'; teamId: number } | { kind: 'chip'; partId: number; teamId: number } | null;

type Props = {
  departments: DepartmentBrief[];
  teams: TeamBrief[];
  /** 팀별 배치된 파트 수 */
  placementCounts: Map<number, number>;
  canEdit: boolean;
  selection: TeamSelection;
  /** 칩을 끄는 중이면 해제 영역을 강조한다. */
  draggingChip: boolean;
  onSelect: (selection: TeamSelection) => void;
};

/** 프로젝트 화면의 팀 풀(전체 팀) + 배치 해제 영역 */
export function TeamPool({ departments, teams, placementCounts, canEdit, selection, draggingChip, onSelect }: Props) {
  const [filter, setFilter] = useState(0);
  const departmentId = departments.some((d) => d.id === filter) ? filter : 0;
  const visible = departmentId ? teams.filter((team) => team.department_id === departmentId) : teams;
  const { setNodeRef, isOver } = useDroppable({ id: 'unassign-zone', data: { unassign: true }, disabled: !canEdit });

  return (
    <aside className={`${ui.card} flex flex-col gap-2`}>
      <h2 className="font-semibold">{PHRASES.flow.poolTitle}</h2>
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
      {canEdit && <p className="text-xs text-slate-500">{PHRASES.flow.poolHint}</p>}
      {visible.length === 0 && <p className="text-sm text-slate-500">{PHRASES.flow.poolEmpty}</p>}
      <ul className="flex max-h-44 flex-wrap content-start gap-2 overflow-y-auto p-1 lg:max-h-[50dvh]">
        {visible.map((team) => (
          <li key={team.id} className="min-w-0 max-w-full">
            <PoolTeam
              team={team}
              count={placementCounts.get(team.id) ?? 0}
              canEdit={canEdit}
              selected={selection?.kind === 'pool' && selection.teamId === team.id}
              onToggle={() =>
                onSelect(selection?.kind === 'pool' && selection.teamId === team.id ? null : { kind: 'pool', teamId: team.id })
              }
            />
          </li>
        ))}
      </ul>
      {canEdit && (
        <div
          ref={setNodeRef}
          className={`rounded-md border-2 border-dashed px-3 py-3 text-center text-sm ${
            isOver
              ? 'border-red-500 bg-red-50 text-red-700'
              : draggingChip
                ? 'border-red-300 bg-red-50/50 text-red-600'
                : 'border-slate-300 text-slate-500'
          }`}
        >
          {PHRASES.flow.unassignZone}
        </div>
      )}
    </aside>
  );
}

type PoolTeamProps = { team: TeamBrief; count: number; canEdit: boolean; selected: boolean; onToggle: () => void };

function PoolTeam({ team, count, canEdit, selected, onToggle }: PoolTeamProps) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `pool-team-${team.id}`,
    data: { kind: 'pool', teamId: team.id },
    disabled: !canEdit,
    attributes: { roleDescription: PHRASES.teamDnd.roleDescription },
  });
  const title = team.leader_name ? PHRASES.flow.leaderOf(team.leader_name) : PHRASES.board.noLeader;
  const content = (
    <>
      {team.leader_user_id !== null && <CrownIcon className="size-3 shrink-0 text-amber-500" />}
      <span className="truncate">{team.name}</span>
      {count > 0 && <span className="shrink-0 rounded-full bg-slate-200 px-1.5 text-xs text-slate-700">{count}</span>}
    </>
  );
  const shape = 'flex max-w-full items-center gap-1 rounded-full border px-3 py-1.5 text-sm';

  if (!canEdit) {
    return (
      <span className={`${shape} border-slate-200 bg-slate-50`} title={title}>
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
      title={title}
      onClick={onToggle}
      className={`${shape} touch-manipulation select-none [-webkit-touch-callout:none] ${
        selected ? 'border-blue-600 bg-blue-100 ring-2 ring-blue-500' : 'border-slate-300 bg-white'
      } ${isDragging ? 'opacity-40' : ''}`}
    >
      {content}
    </button>
  );
}
