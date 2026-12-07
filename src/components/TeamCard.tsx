import { useDroppable } from '@dnd-kit/core';
import { PHRASES } from '../phrases';
import type { Team, UserSummary } from '../types';
import { ui } from '../ui';
import { CloseIcon, CrownIcon, PencilIcon, TrashIcon } from './icons';

type Props = {
  team: Team;
  usersById: Map<number, UserSummary>;
  canEdit: boolean;
  canDelete: boolean;
  selectedUserId: number | null;
  busy: boolean;
  onRename: () => void;
  onDelete: () => void;
  onPlace: (userId: number) => void;
  onRemove: (userId: number) => void;
  onLeaderChange: (userId: number | null) => void;
};

export function TeamCard(props: Props) {
  const { team, usersById, canEdit, canDelete, selectedUserId, busy } = props;
  const { setNodeRef, isOver } = useDroppable({ id: `team-${team.id}`, data: { teamId: team.id }, disabled: !canEdit });
  const nameOf = (userId: number) => usersById.get(userId)?.name ?? PHRASES.board.unknownUser;
  const alreadyMember = selectedUserId !== null && team.member_ids.includes(selectedUserId);

  return (
    <article
      ref={setNodeRef}
      className={`flex min-w-0 flex-col gap-2 rounded-lg border p-3 shadow-sm ${
        isOver ? 'border-blue-500 bg-blue-50 ring-2 ring-blue-400' : 'border-slate-200 bg-white'
      }`}
    >
      <div className="flex items-start gap-1">
        <div className="min-w-0 flex-1">
          <h3 className="break-words font-semibold">{team.name}</h3>
          <p className="flex items-center gap-1 text-sm text-slate-500">
            {team.leader_user_id === null ? (
              PHRASES.board.noLeader
            ) : (
              <>
                <CrownIcon className="size-4 shrink-0 text-amber-500" />
                <span className="truncate">
                  {PHRASES.board.leader} {nameOf(team.leader_user_id)}
                </span>
              </>
            )}
          </p>
        </div>
        {canEdit && (
          <button type="button" className={ui.icon} aria-label={PHRASES.board.renameTeam(team.name)} onClick={props.onRename}>
            <PencilIcon />
          </button>
        )}
        {canDelete && (
          <button type="button" className={ui.icon} aria-label={PHRASES.board.deleteTeam(team.name)} onClick={props.onDelete}>
            <TrashIcon />
          </button>
        )}
      </div>

      {team.member_ids.length === 0 ? (
        <p className="text-sm text-slate-400">{PHRASES.board.noMembers}</p>
      ) : (
        <ul className="flex flex-wrap gap-2">
          {team.member_ids.map((userId) => {
            const isLeader = team.leader_user_id === userId;
            const name = nameOf(userId);
            const leaderLabel = isLeader ? PHRASES.board.unsetLeader(name) : PHRASES.board.setLeader(name);
            return (
              <li
                key={userId}
                className={`flex min-w-0 max-w-full items-center rounded-full border text-sm ${
                  isLeader ? 'border-amber-400 bg-amber-50' : 'border-slate-200 bg-slate-50'
                } ${canEdit ? 'p-0.5' : 'px-3 py-1'}`}
              >
                {canEdit ? (
                  <button
                    type="button"
                    className={`${ui.iconBase} ${isLeader ? 'text-amber-500' : 'text-slate-300'}`}
                    aria-label={leaderLabel}
                    aria-pressed={isLeader}
                    title={leaderLabel}
                    disabled={busy}
                    onClick={() => props.onLeaderChange(isLeader ? null : userId)}
                  >
                    <CrownIcon />
                  </button>
                ) : (
                  isLeader && <CrownIcon className="mr-1 size-4 shrink-0 text-amber-500" />
                )}
                <span className="truncate">{name}</span>
                {canEdit && (
                  <button
                    type="button"
                    className={ui.icon}
                    aria-label={PHRASES.board.removeMember(name)}
                    disabled={busy}
                    onClick={() => props.onRemove(userId)}
                  >
                    <CloseIcon />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {canEdit && selectedUserId !== null && (
        <button
          type="button"
          className={`${ui.primary} mt-auto`}
          disabled={busy || alreadyMember}
          onClick={() => props.onPlace(selectedUserId)}
        >
          {alreadyMember ? PHRASES.board.alreadyPlaced : PHRASES.board.placeHere}
        </button>
      )}
    </article>
  );
}
