import { useDraggable } from '@dnd-kit/core';
import { useEffect, useRef, useState } from 'react';
import { PART_STATUSES, type PartTeamStatus } from '../partStatus';
import { PHRASES } from '../phrases';
import type { PartTeam, TeamBrief } from '../types';
import { ui } from '../ui';
import { CloseIcon, CrownIcon } from './icons';
import { StatusBulb } from './StatusBulb';

type Props = {
  partTeam: PartTeam;
  team: TeamBrief | undefined;
  canEdit: boolean;
  /** 관리자 또는 해당 팀 팀장 */
  canChangeStatus: boolean;
  selected: boolean;
  busy: boolean;
  onSelect: () => void;
  onRemove: () => void;
  onStatusChange: (status: PartTeamStatus) => void;
};

/** 파트 카드 위 팀 칩: 전구(상태) + 팀 이름 + 해제 버튼. 편집 권한이 있으면 다른 파트로 끌어 옮길 수 있다. */
export function PartTeamChip(props: Props) {
  const { partTeam, team, canEdit, canChangeStatus, selected, busy } = props;
  const teamName = team?.name ?? PHRASES.flow.unknownTeam;
  const statusName = PHRASES.status[partTeam.status];
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `chip-${partTeam.part_id}-${partTeam.team_id}`,
    data: { kind: 'chip', partId: partTeam.part_id, teamId: partTeam.team_id },
    disabled: !canEdit,
    attributes: { roleDescription: PHRASES.teamDnd.roleDescription },
  });
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const close = (event: PointerEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent) {
        if (event.key === 'Escape') setMenuOpen(false);
        return;
      }
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', close);
    };
  }, [menuOpen]);

  const leaderTitle = team?.leader_name ? PHRASES.flow.leaderOf(team.leader_name) : PHRASES.board.noLeader;

  return (
    <li
      className={`relative flex min-w-0 max-w-full items-center rounded-full border bg-white text-sm ${
        selected ? 'border-blue-600 ring-2 ring-blue-500' : 'border-slate-300'
      } ${isDragging ? 'opacity-40' : ''}`}
    >
      <div ref={menuRef} className="relative flex shrink-0">
        {canChangeStatus ? (
          <button
            type="button"
            className={`${ui.iconBase} size-7`}
            aria-label={PHRASES.flow.changeStatus(teamName, statusName)}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            title={statusName}
            disabled={busy}
            onClick={() => setMenuOpen((open) => !open)}
          >
            <StatusBulb status={partTeam.status} className="size-3.5" />
          </button>
        ) : (
          <span
            className="inline-flex size-7 items-center justify-center"
            role="img"
            aria-label={PHRASES.flow.statusOf(teamName, statusName)}
            title={statusName}
          >
            <StatusBulb status={partTeam.status} className="size-3.5" />
          </span>
        )}
        {menuOpen && (
          <div
            role="menu"
            className="absolute left-0 top-full z-30 mt-1 flex w-32 flex-col rounded-md border border-slate-200 bg-white py-1 shadow-lg"
          >
            {PART_STATUSES.map((status) => (
              <button
                key={status}
                type="button"
                role="menuitemradio"
                aria-checked={partTeam.status === status}
                className={`flex items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-slate-100 ${
                  partTeam.status === status ? 'font-semibold' : ''
                }`}
                onClick={() => {
                  setMenuOpen(false);
                  if (status !== partTeam.status) props.onStatusChange(status);
                }}
              >
                <StatusBulb status={status} />
                {PHRASES.status[status]}
              </button>
            ))}
          </div>
        )}
      </div>

      {canEdit ? (
        <button
          ref={setNodeRef}
          type="button"
          {...attributes}
          {...listeners}
          aria-pressed={selected}
          aria-label={PHRASES.flow.chipSelect(teamName)}
          title={leaderTitle}
          onClick={props.onSelect}
          className="flex min-w-0 touch-manipulation select-none items-center gap-1 py-1 pr-1 [-webkit-touch-callout:none]"
        >
          {team?.leader_user_id != null && <CrownIcon className="size-3 shrink-0 text-amber-500" />}
          <span className="truncate">{teamName}</span>
        </button>
      ) : (
        <span className="flex min-w-0 items-center gap-1 py-1 pr-3" title={leaderTitle}>
          <span className="truncate">{teamName}</span>
        </span>
      )}

      {canEdit && (
        <button
          type="button"
          className={`${ui.icon} size-7`}
          aria-label={PHRASES.flow.removeTeam(teamName)}
          disabled={busy}
          onClick={props.onRemove}
        >
          <CloseIcon />
        </button>
      )}
    </li>
  );
}
