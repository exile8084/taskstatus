import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  pointerWithin,
  rectIntersection,
  TouchSensor,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
} from '@dnd-kit/core';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiRequestError, errorMessage } from '../api';
import { PHRASES } from '../phrases';
import type { Department, Team, UserDetail, UserSummary } from '../types';
import { ui } from '../ui';
import { ConfirmDeleteModal } from './ConfirmDeleteModal';
import { MousePenSensor } from './dndSensors';
import { LoadState } from './LoadState';
import { MemberPool } from './MemberPool';
import { NameModal } from './NameModal';
import { TeamCard } from './TeamCard';
import { useToast } from './Toast';
import { POLL_INTERVAL_MS, usePolling } from '../usePolling';

type Board = { departments: Department[]; users: UserSummary[]; teams: Team[] };
type Dialog = { type: 'create'; departmentId: number } | { type: 'rename' | 'delete'; team: Team } | null;

/** 포인터가 놓인 카드를 우선하고, 키보드 드래그처럼 포인터가 없으면 겹침 면적으로 판정 */
const collisionDetection: CollisionDetection = (args) =>
  args.pointerCoordinates ? pointerWithin(args) : rectIntersection(args);

type Props = {
  user: UserDetail;
  /** 서버가 403을 돌려주면 권한 정보를 다시 읽는다. */
  onForbidden: () => void;
};

export function TeamBoard({ user, onForbidden }: Props) {
  const toast = useToast();
  const [board, setBoard] = useState<Board | null>(null);
  const [loadError, setLoadError] = useState('');
  const [departmentId, setDepartmentId] = useState(user.department_id);
  const [selectedUserId, setSelectedUserId] = useState<number | null>(null);
  const [draggingUserId, setDraggingUserId] = useState<number | null>(null);
  const [busyTeams, setBusyTeams] = useState<ReadonlySet<number>>(new Set());
  const [dialog, setDialog] = useState<Dialog>(null);
  const sequence = useRef(0);

  const reload = useCallback(async () => {
    const current = ++sequence.current;
    try {
      const result = await api.board();
      if (current !== sequence.current) return;
      setBoard({ departments: result.departments, users: result.users, teams: result.teams });
      setLoadError('');
    } catch (caught) {
      if (current !== sequence.current) return;
      setLoadError(errorMessage(caught));
      toast(errorMessage(caught), 'error');
    }
  }, [toast]);

  useEffect(() => {
    void reload();
  }, [reload]);

  // 다른 사용자의 변경을 주기적으로 조용히 반영 (드래그·모달·변경 요청 중에는 건너뜀)
  const { markMutation } = usePolling(
    async (isStale) => {
      if (!board) return;
      const result = await api.board();
      if (isStale()) return;
      setBoard({ departments: result.departments, users: result.users, teams: result.teams });
    },
    { intervalMs: POLL_INTERVAL_MS, paused: draggingUserId !== null || dialog !== null || busyTeams.size > 0 },
  );

  const sensors = useSensors(
    useSensor(MousePenSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 5 } }),
    // Enter 는 "선택"(클릭)에 남겨 두고, 드래그 시작은 Space 만 사용
    useSensor(KeyboardSensor, { keyboardCodes: { start: ['Space'], cancel: ['Escape'], end: ['Space', 'Enter'] } }),
  );

  const usersById = useMemo(() => new Map((board?.users ?? []).map((u) => [u.id, u])), [board?.users]);
  const teamCounts = useMemo(() => {
    const counts = new Map<number, number>();
    board?.teams.forEach((team) => team.member_ids.forEach((id) => counts.set(id, (counts.get(id) ?? 0) + 1)));
    return counts;
  }, [board?.teams]);

  if (!board) return <LoadState error={loadError} onRetry={reload} />;

  const canCreate = user.can_team_create;
  const canEdit = user.can_team_edit;
  const canDelete = user.can_team_delete;
  const department = board.departments.find((d) => d.id === departmentId) ?? board.departments[0];
  const teams = board.teams.filter((team) => team.department_id === department?.id);
  const selected = canEdit && selectedUserId !== null ? usersById.get(selectedUserId) : undefined;

  /** 서버 응답의 팀으로 로컬 상태 갱신 */
  const applyTeams = (update: (list: Team[]) => Team[]) => {
    setBoard((current) => current && { ...current, teams: update(current.teams) });
  };
  const replaceTeam = (team: Team) => applyTeams((list) => list.map((t) => (t.id === team.id ? team : t)));

  const handleFailure = (caught: unknown) => {
    if (caught instanceof ApiRequestError && caught.code === 'forbidden') onForbidden();
    void reload();
  };

  const runOnTeam = async (teamId: number, task: () => Promise<{ team: Team }>) => {
    markMutation();
    setBusyTeams((set) => new Set(set).add(teamId));
    try {
      replaceTeam((await task()).team);
    } catch (caught) {
      toast(errorMessage(caught), 'error');
      handleFailure(caught);
    } finally {
      setBusyTeams((set) => {
        const next = new Set(set);
        next.delete(teamId);
        return next;
      });
    }
  };

  const addMember = (teamId: number, userId: number) => {
    const team = board.teams.find((t) => t.id === teamId);
    if (!canEdit || !team || team.member_ids.includes(userId)) return;
    void runOnTeam(teamId, () => api.teamMemberAdd(teamId, userId));
  };

  /** 모달 안에서 실행하는 작업: 오류는 모달에 표시하도록 다시 던진다. */
  const runInModal = async (task: () => Promise<void>) => {
    markMutation();
    try {
      await task();
      setDialog(null);
    } catch (caught) {
      handleFailure(caught);
      throw caught;
    }
  };

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    setDraggingUserId(null);
    const userId = active.data.current?.userId as number | undefined;
    const teamId = over?.data.current?.teamId as number | undefined;
    if (userId !== undefined && teamId !== undefined) addMember(teamId, userId);
  };

  const userName = (id: string | number) =>
    usersById.get(Number(String(id).replace('pool-user-', '')))?.name ?? PHRASES.board.unknownUser;
  const teamName = (id: string | number) => board.teams.find((t) => `team-${t.id}` === id)?.name ?? '';

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collisionDetection}
      onDragStart={({ active }) => setDraggingUserId((active.data.current?.userId as number | undefined) ?? null)}
      onDragCancel={() => setDraggingUserId(null)}
      onDragEnd={onDragEnd}
      accessibility={{
        screenReaderInstructions: { draggable: PHRASES.dnd.instructions },
        announcements: {
          onDragStart: ({ active }) => PHRASES.dnd.start(userName(active.id)),
          onDragOver: ({ active, over }) =>
            over ? PHRASES.dnd.over(userName(active.id), teamName(over.id)) : undefined,
          onDragEnd: ({ active, over }) =>
            over ? PHRASES.dnd.drop(userName(active.id), teamName(over.id)) : PHRASES.dnd.cancel(userName(active.id)),
          onDragCancel: ({ active }) => PHRASES.dnd.cancel(userName(active.id)),
        },
      }}
    >
      <div className="flex min-w-0 flex-col gap-3">
        {board.departments.length === 0 ? (
          <p className="text-sm text-slate-500">{PHRASES.board.noDepartments}</p>
        ) : (
          <div className="flex gap-2 overflow-x-auto pb-1" role="group" aria-label={PHRASES.board.departmentTabs}>
            {board.departments.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`${ui.tab} max-w-48 truncate ${item.id === department?.id ? ui.tabActive : ui.tabIdle}`}
                aria-pressed={item.id === department?.id}
                onClick={() => setDepartmentId(item.id)}
              >
                {item.name}
              </button>
            ))}
          </div>
        )}

        <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-[minmax(0,1fr)_18rem]">
          <div className="min-w-0 lg:sticky lg:top-3 lg:order-2">
            <MemberPool
              departments={board.departments}
              users={board.users}
              teamCounts={teamCounts}
              canEdit={canEdit}
              selectedUserId={selectedUserId}
              onSelect={setSelectedUserId}
            />
          </div>

          <section className="flex min-w-0 flex-col gap-3 lg:order-1">
            {canCreate && department && (
              <div className="flex justify-end">
                <button
                  type="button"
                  className={ui.primary}
                  onClick={() => setDialog({ type: 'create', departmentId: department.id })}
                >
                  {PHRASES.board.addTeam}
                </button>
              </div>
            )}
            {department && teams.length === 0 && <p className="text-sm text-slate-500">{PHRASES.board.noTeams}</p>}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {teams.map((team) => (
                <TeamCard
                  key={team.id}
                  team={team}
                  usersById={usersById}
                  canEdit={canEdit}
                  canDelete={canDelete}
                  selectedUserId={selected?.id ?? null}
                  busy={busyTeams.has(team.id)}
                  onRename={() => setDialog({ type: 'rename', team })}
                  onDelete={() => setDialog({ type: 'delete', team })}
                  onPlace={(userId) => addMember(team.id, userId)}
                  onRemove={(userId) => void runOnTeam(team.id, () => api.teamMemberRemove(team.id, userId))}
                  onLeaderChange={(userId) =>
                    void runOnTeam(team.id, () => api.teamUpdate(team.id, { leader_user_id: userId }))
                  }
                />
              ))}
            </div>
          </section>
        </div>

        {selected && (
          <div className="sticky bottom-3 z-10 flex items-center gap-2 rounded-lg border border-blue-300 bg-blue-50 px-3 py-2 shadow">
            <span className="min-w-0 flex-1 truncate text-sm font-medium">{PHRASES.board.selected(selected.name)}</span>
            <button type="button" className={ui.secondary} onClick={() => setSelectedUserId(null)}>
              {PHRASES.board.clearSelection}
            </button>
          </div>
        )}
      </div>

      <DragOverlay>
        {draggingUserId !== null && (
          <div className="inline-block max-w-48 truncate rounded-full border border-blue-600 bg-white px-3 py-1.5 text-sm shadow-lg">
            {usersById.get(draggingUserId)?.name}
          </div>
        )}
      </DragOverlay>

      {dialog?.type === 'create' && (
        <NameModal
          title={PHRASES.board.createTeamTitle}
          label={PHRASES.board.teamName}
          submitLabel={PHRASES.common.create}
          onClose={() => setDialog(null)}
          onSubmit={(name) =>
            runInModal(async () => {
              const { team } = await api.teamCreate(dialog.departmentId, name);
              applyTeams((list) => [...list, team]);
            })
          }
        />
      )}
      {dialog?.type === 'rename' && (
        <NameModal
          title={PHRASES.board.renameTeamTitle}
          label={PHRASES.board.teamName}
          submitLabel={PHRASES.common.save}
          initialName={dialog.team.name}
          onClose={() => setDialog(null)}
          onSubmit={(name) =>
            runInModal(async () => {
              replaceTeam((await api.teamUpdate(dialog.team.id, { name })).team);
            })
          }
        />
      )}
      {dialog?.type === 'delete' && (
        <ConfirmDeleteModal
          title={PHRASES.board.deleteTeamTitle}
          message={PHRASES.board.deleteTeamConfirm(dialog.team.name)}
          onClose={() => setDialog(null)}
          onConfirm={() =>
            runInModal(async () => {
              await api.teamDelete(dialog.team.id);
              applyTeams((list) => list.filter((t) => t.id !== dialog.team.id));
            })
          }
        />
      )}
    </DndContext>
  );
}
