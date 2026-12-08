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
  type UniqueIdentifier,
} from '@dnd-kit/core';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiRequestError, errorMessage } from '../api';
import { wouldCreateCycle, type PartTeamStatus } from '../partStatus';
import { PHRASES } from '../phrases';
import type { DepartmentBrief, Part, PartTeam, Project, ProjectDetail, UserDetail } from '../types';
import { ui } from '../ui';
import { POLL_INTERVAL_MS, usePolling } from '../usePolling';
import { ConfirmDeleteModal } from './ConfirmDeleteModal';
import { MousePenSensor } from './dndSensors';
import { FlowCanvas } from './FlowCanvas';
import { BackIcon, LockIcon, PencilIcon, TrashIcon } from './icons';
import { LoadState } from './LoadState';
import { PartFormModal } from './PartFormModal';
import { ProjectFormModal } from './ProjectFormModal';
import { ProjectList } from './ProjectList';
import { TeamPool, type TeamSelection } from './TeamPool';
import { useToast } from './Toast';

type ListData = { departments: DepartmentBrief[]; projects: Project[] };
type Dialog =
  | { type: 'projectCreate' }
  | { type: 'projectEdit' | 'projectDelete'; project: Project }
  | { type: 'partCreate'; x: number; y: number }
  | { type: 'partEdit' | 'partDelete'; part: Part }
  | null;
type DragItem = { kind: 'pool'; teamId: number } | { kind: 'chip'; partId: number; teamId: number };

/**
 * 캔버스 스크롤 영역 안의 드롭 대상(파트 카드)은 화면에 보이는 부분만 남긴다.
 * dnd-kit 의 사각형은 overflow 클리핑을 모르므로, 가려진 카드가 팀 풀·해제 영역 위에서 드롭을 받지 않게 한다.
 * 스크롤 영역 밖의 대상(unassign-zone)은 그대로 둔다. 모두 화면 좌표라 줌 배율과 무관하다.
 */
const clipToCanvas = ({ droppableContainers, droppableRects }: Parameters<CollisionDetection>[0]) => {
  const clipped = new Map(droppableRects);
  for (const { id, node } of droppableContainers) {
    const rect = clipped.get(id);
    const viewport = node.current?.closest<HTMLElement>('[data-flow-viewport]');
    if (!rect || !viewport) continue;
    // 테두리·스크롤바를 뺀 실제 표시 영역
    const box = viewport.getBoundingClientRect();
    const top = Math.max(rect.top, box.top + viewport.clientTop);
    const left = Math.max(rect.left, box.left + viewport.clientLeft);
    const bottom = Math.min(rect.bottom, box.top + viewport.clientTop + viewport.clientHeight);
    const right = Math.min(rect.right, box.left + viewport.clientLeft + viewport.clientWidth);
    if (right <= left || bottom <= top) clipped.delete(id);
    else clipped.set(id, { top, left, bottom, right, width: right - left, height: bottom - top });
  }
  return clipped;
};

/** 포인터가 놓인 카드를 우선하고, 키보드 드래그처럼 포인터가 없으면 겹침 면적으로 판정 */
const collisionDetection: CollisionDetection = (args) => {
  const visible = { ...args, droppableRects: clipToCanvas(args) };
  return args.pointerCoordinates ? pointerWithin(visible) : rectIntersection(visible);
};

const pickDetail = (result: ProjectDetail): ProjectDetail => ({
  project: result.project,
  parts: result.parts,
  edges: result.edges,
  part_teams: result.part_teams,
  teams: result.teams,
  departments: result.departments,
});

const isProjectGone = (caught: unknown) => caught instanceof ApiRequestError && caught.code === 'project_not_found';

type Props = {
  user: UserDetail;
  /** 서버가 403을 돌려주면 권한 정보를 다시 읽는다. */
  onForbidden: () => void;
};

/** 프로젝트 목록·선택·상세 로딩·폴링을 소유하는 작업 흐름 화면 */
export function ProjectView({ user, onForbidden }: Props) {
  const toast = useToast();
  const [list, setList] = useState<ListData | null>(null);
  const [listError, setListError] = useState('');
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const selectedRef = useRef<number | null>(null);
  selectedRef.current = selectedId;
  const [detail, setDetail] = useState<ProjectDetail | null>(null);
  const [detailError, setDetailError] = useState('');
  const [dialog, setDialog] = useState<Dialog>(null);
  const [selection, setSelection] = useState<TeamSelection>(null);
  const [dragging, setDragging] = useState<DragItem | null>(null);
  const [interacting, setInteracting] = useState(false);
  const [busyParts, setBusyParts] = useState<ReadonlySet<number>>(new Set());
  const [pending, setPending] = useState(0);
  const listSeq = useRef(0);
  const detailSeq = useRef(0);

  const loadList = useCallback(async () => {
    const current = ++listSeq.current;
    try {
      const result = await api.projects();
      if (current !== listSeq.current) return;
      setList({ departments: result.departments, projects: result.projects });
      setListError('');
    } catch (caught) {
      if (current !== listSeq.current) return;
      setListError(errorMessage(caught));
    }
  }, []);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const leaveProject = useCallback(
    (notice?: string) => {
      detailSeq.current += 1;
      setSelectedId(null);
      setDetail(null);
      setDetailError('');
      setSelection(null);
      setDialog(null);
      if (notice) toast(notice, 'error');
      void loadList();
    },
    [loadList, toast],
  );

  const loadDetail = useCallback(
    async (projectId: number) => {
      const current = ++detailSeq.current;
      try {
        const result = await api.projectDetail(projectId);
        if (current !== detailSeq.current) return;
        setDetail(pickDetail(result));
        setDetailError('');
      } catch (caught) {
        if (current !== detailSeq.current) return;
        if (isProjectGone(caught)) leaveProject(PHRASES.projects.removed);
        else setDetailError(errorMessage(caught));
      }
    },
    [leaveProject],
  );

  const openProject = (project: Project) => {
    setSelectedId(project.id);
    setDetail(null);
    setDetailError('');
    setSelection(null);
    void loadDetail(project.id);
  };

  // 프로젝트 상세 폴링: 7초마다 project_detail 1회로 화면 전체 갱신
  const { markMutation } = usePolling(
    async (isStale) => {
      const projectId = selectedRef.current;
      if (projectId === null) return;
      try {
        const result = await api.projectDetail(projectId);
        if (isStale() || selectedRef.current !== projectId) return;
        setDetail(pickDetail(result));
      } catch (caught) {
        if (isProjectGone(caught) && selectedRef.current === projectId) leaveProject(PHRASES.projects.removed);
      }
    },
    {
      intervalMs: POLL_INTERVAL_MS,
      paused: detail === null || dialog !== null || dragging !== null || interacting || pending > 0,
    },
  );

  const sensors = useSensors(
    useSensor(MousePenSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 5 } }),
    // Enter 는 "선택"(클릭)에 남겨 두고, 드래그 시작은 Space 만 사용
    useSensor(KeyboardSensor, { keyboardCodes: { start: ['Space'], cancel: ['Escape'], end: ['Space', 'Enter'] } }),
  );

  const teamsById = useMemo(() => new Map((detail?.teams ?? []).map((team) => [team.id, team])), [detail?.teams]);
  const placementCounts = useMemo(() => {
    const counts = new Map<number, number>();
    detail?.part_teams.forEach((item) => counts.set(item.team_id, (counts.get(item.team_id) ?? 0) + 1));
    return counts;
  }, [detail?.part_teams]);

  // ---------- 공통 실패 처리 ----------
  const handleFailure = (caught: unknown, projectId: number | null) => {
    if (isProjectGone(caught)) {
      leaveProject(PHRASES.projects.removed);
      return;
    }
    if (caught instanceof ApiRequestError && caught.code === 'forbidden') onForbidden();
    if (projectId !== null && selectedRef.current === projectId) void loadDetail(projectId);
    else void loadList();
  };

  const applyDetail = (update: (current: ProjectDetail) => ProjectDetail) => {
    setDetail((current) => current && update(current));
  };

  /** 상세 화면 즉시 변경 요청. 성공하면 응답으로 로컬 상태를 갱신하고, 실패하면 토스트 + 재조회. */
  const mutate = async <T,>(partIds: number[], task: () => Promise<T>, apply: (result: T) => void) => {
    const projectId = selectedRef.current;
    markMutation();
    setPending((n) => n + 1);
    setBusyParts((set) => {
      const next = new Set(set);
      partIds.forEach((id) => next.add(id));
      return next;
    });
    try {
      const result = await task();
      if (selectedRef.current === projectId) apply(result);
    } catch (caught) {
      if (!isProjectGone(caught)) toast(errorMessage(caught), 'error');
      handleFailure(caught, projectId);
    } finally {
      setPending((n) => n - 1);
      setBusyParts((set) => {
        const next = new Set(set);
        partIds.forEach((id) => next.delete(id));
        return next;
      });
    }
  };

  /** 모달 안에서 실행하는 작업: 오류는 모달에 표시하도록 다시 던진다. */
  const runInModal = async (task: () => Promise<void>) => {
    const projectId = selectedRef.current;
    markMutation();
    try {
      await task();
      setDialog(null);
    } catch (caught) {
      if (isProjectGone(caught)) {
        leaveProject(PHRASES.projects.removed);
        return;
      }
      handleFailure(caught, projectId);
      throw caught;
    }
  };

  // ---------- 목록 화면 ----------
  if (selectedId === null || !detail) {
    if (selectedId !== null) {
      return (
        <div className="flex flex-col gap-2">
          <button type="button" className={`${ui.secondary} self-start`} onClick={() => leaveProject()}>
            <BackIcon />
            {PHRASES.projects.back}
          </button>
          <LoadState error={detailError} onRetry={() => void loadDetail(selectedId)} />
        </div>
      );
    }
    if (!list) return <LoadState error={listError} onRetry={loadList} />;
    return (
      <>
        <ProjectList
          user={user}
          departments={list.departments}
          projects={list.projects}
          onOpen={openProject}
          onCreate={() => setDialog({ type: 'projectCreate' })}
          onEdit={(project) => setDialog({ type: 'projectEdit', project })}
          onDelete={(project) => setDialog({ type: 'projectDelete', project })}
        />
        {renderProjectDialogs(list.departments)}
      </>
    );
  }

  function renderProjectDialogs(departments: DepartmentBrief[]) {
    const replaceProject = (project: Project) => {
      setList((current) => current && { ...current, projects: current.projects.map((p) => (p.id === project.id ? project : p)) });
      applyDetail((current) => (current.project.id === project.id ? { ...current, project } : current));
    };
    return (
      <>
        {(dialog?.type === 'projectCreate' || dialog?.type === 'projectEdit') && (
          <ProjectFormModal
            user={user}
            departments={departments}
            project={dialog.type === 'projectEdit' ? dialog.project : undefined}
            onClose={() => setDialog(null)}
            onCreate={(input) =>
              runInModal(async () => {
                const { project } = await api.projectCreate(input);
                setList((current) => current && { ...current, projects: [...current.projects, project] });
                void loadList();
              })
            }
            onUpdate={(changes) =>
              runInModal(async () => {
                if (dialog.type !== 'projectEdit') return;
                const { project } = await api.projectUpdate(dialog.project.id, changes);
                replaceProject(project);
              })
            }
          />
        )}
        {dialog?.type === 'projectDelete' && (
          <ConfirmDeleteModal
            title={PHRASES.projects.deleteTitle}
            message={PHRASES.projects.deleteConfirm(dialog.project.name)}
            onClose={() => setDialog(null)}
            onConfirm={() =>
              runInModal(async () => {
                await api.projectDelete(dialog.project.id);
                setList((current) => current && { ...current, projects: current.projects.filter((p) => p.id !== dialog.project.id) });
                if (selectedRef.current === dialog.project.id) leaveProject();
              })
            }
          />
        )}
      </>
    );
  }

  // ---------- 상세(다이어그램) 화면 ----------
  const project = detail.project;
  const projectId = project.id;
  const canEdit = user.can_project_edit;
  const teamName = (teamId: number) => teamsById.get(teamId)?.name ?? PHRASES.flow.unknownTeam;
  const partName = (partId: number) => detail.parts.find((p) => p.id === partId)?.name ?? '';

  // 사라진 팀·칩을 가리키는 선택은 무시
  const activeSelection: TeamSelection =
    canEdit && selection
      ? selection.kind === 'pool'
        ? teamsById.has(selection.teamId)
          ? selection
          : null
        : detail.part_teams.some((pt) => pt.part_id === selection.partId && pt.team_id === selection.teamId)
          ? selection
          : null
      : null;

  const upsertPartTeam = (rows: PartTeam[], row: PartTeam) =>
    rows.some((pt) => pt.part_id === row.part_id && pt.team_id === row.team_id)
      ? rows.map((pt) => (pt.part_id === row.part_id && pt.team_id === row.team_id ? row : pt))
      : [...rows, row];

  const addTeam = (partId: number, teamId: number) => {
    if (detail.part_teams.some((pt) => pt.part_id === partId && pt.team_id === teamId)) return;
    void mutate([partId], () => api.partTeamAdd(projectId, partId, teamId), ({ part_team }) =>
      applyDetail((d) => ({ ...d, part_teams: upsertPartTeam(d.part_teams, part_team) })),
    );
  };

  const moveTeam = (fromPartId: number, toPartId: number, teamId: number) => {
    if (fromPartId === toPartId) return;
    void mutate([fromPartId, toPartId], () => api.partTeamMove(projectId, fromPartId, toPartId, teamId), ({ part_team }) =>
      applyDetail((d) => ({
        ...d,
        part_teams: upsertPartTeam(
          d.part_teams.filter((pt) => !(pt.part_id === fromPartId && pt.team_id === teamId)),
          part_team,
        ),
      })),
    );
  };

  const removeTeam = (partId: number, teamId: number) => {
    void mutate([partId], () => api.partTeamRemove(projectId, partId, teamId), () =>
      applyDetail((d) => ({ ...d, part_teams: d.part_teams.filter((pt) => !(pt.part_id === partId && pt.team_id === teamId)) })),
    );
  };

  const changeStatus = (partId: number, teamId: number, status: PartTeamStatus) => {
    void mutate([partId], () => api.partTeamStatus(projectId, partId, teamId, status), ({ part_team }) =>
      applyDetail((d) => ({ ...d, part_teams: upsertPartTeam(d.part_teams, part_team) })),
    );
  };

  const movePart = (partId: number, x: number, y: number) => {
    // 낙관적 반영 후 1회 전송, 실패 시 재조회로 원위치
    applyDetail((d) => ({ ...d, parts: d.parts.map((p) => (p.id === partId ? { ...p, pos_x: x, pos_y: y } : p)) }));
    void mutate([partId], () => api.partUpdate(projectId, partId, { pos_x: x, pos_y: y }), ({ part }) =>
      applyDetail((d) => ({ ...d, parts: d.parts.map((p) => (p.id === part.id ? part : p)) })),
    );
  };

  const createEdge = (fromPartId: number, toPartId: number) => {
    if (wouldCreateCycle(detail.edges, fromPartId, toPartId)) {
      toast(PHRASES.errors.edge_cycle, 'error');
      return;
    }
    if (detail.edges.some((e) => e.from_part_id === fromPartId && e.to_part_id === toPartId)) return;
    void mutate([fromPartId, toPartId], () => api.edgeCreate(projectId, fromPartId, toPartId), ({ edge }) =>
      applyDetail((d) => (d.edges.some((e) => e.id === edge.id) ? d : { ...d, edges: [...d.edges, edge] })),
    );
  };

  const deleteEdge = (edgeId: number) => {
    void mutate([], () => api.edgeDelete(projectId, edgeId), () =>
      applyDetail((d) => ({ ...d, edges: d.edges.filter((e) => e.id !== edgeId) })),
    );
  };

  const placeSelection = (partId: number) => {
    if (!activeSelection) return;
    if (activeSelection.kind === 'pool') addTeam(partId, activeSelection.teamId);
    else moveTeam(activeSelection.partId, partId, activeSelection.teamId);
    setSelection(null);
  };

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    setDragging(null);
    const item = active.data.current as DragItem | undefined;
    if (!item || !over) return;
    const target = over.data.current as { partId?: number; unassign?: boolean } | undefined;
    if (target?.unassign) {
      if (item.kind === 'chip') removeTeam(item.partId, item.teamId);
      return;
    }
    if (target?.partId === undefined) return;
    if (item.kind === 'pool') addTeam(target.partId, item.teamId);
    else if (item.partId !== target.partId) moveTeam(item.partId, target.partId, item.teamId);
  };

  const dragLabel = (id: UniqueIdentifier) => {
    const match = /^(?:pool-team-(\d+)|chip-\d+-(\d+))$/.exec(String(id));
    return teamName(Number(match?.[1] ?? match?.[2] ?? 0));
  };
  const dropLabel = (id: UniqueIdentifier) => {
    const text = String(id);
    if (text === 'unassign-zone') return PHRASES.flow.unassignZone;
    return partName(Number(text.replace('part-', '')));
  };

  const selectionText = activeSelection
    ? activeSelection.kind === 'pool'
      ? PHRASES.flow.selectedTeam(teamName(activeSelection.teamId))
      : PHRASES.flow.selectedChip(teamName(activeSelection.teamId), partName(activeSelection.partId))
    : '';

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collisionDetection}
      onDragStart={({ active }) => setDragging((active.data.current as DragItem | undefined) ?? null)}
      onDragCancel={() => setDragging(null)}
      onDragEnd={onDragEnd}
      accessibility={{
        screenReaderInstructions: { draggable: PHRASES.dnd.instructions },
        announcements: {
          onDragStart: ({ active }) => PHRASES.teamDnd.start(dragLabel(active.id)),
          onDragOver: ({ active, over }) => (over ? PHRASES.teamDnd.over(dragLabel(active.id), dropLabel(over.id)) : undefined),
          onDragEnd: ({ active, over }) =>
            over ? PHRASES.teamDnd.drop(dragLabel(active.id), dropLabel(over.id)) : PHRASES.teamDnd.cancel(dragLabel(active.id)),
          onDragCancel: ({ active }) => PHRASES.teamDnd.cancel(dragLabel(active.id)),
        },
      }}
    >
      <div className="flex min-w-0 flex-col gap-3">
        <div className="flex min-w-0 flex-wrap items-start gap-2">
          <button type="button" className={ui.secondary} onClick={() => leaveProject()}>
            <BackIcon />
            {PHRASES.projects.back}
          </button>
          <div className="min-w-0 flex-1 basis-48">
            <h2 className="flex min-w-0 items-center gap-1 text-lg font-semibold">
              {project.is_secret && <LockIcon className="size-4 shrink-0 text-amber-600" />}
              <span className="truncate">{project.name}</span>
              {project.is_secret && (
                <span className="shrink-0 rounded-full bg-amber-100 px-1.5 text-xs font-normal text-amber-800">
                  {PHRASES.projects.secretBadge}
                </span>
              )}
            </h2>
            <p className="text-xs text-slate-500">{project.department_name}</p>
            {project.description && <p className="break-words text-sm text-slate-600">{project.description}</p>}
          </div>
          {canEdit && (
            <button
              type="button"
              className={ui.icon}
              aria-label={PHRASES.projects.editProject(project.name)}
              onClick={() => setDialog({ type: 'projectEdit', project })}
            >
              <PencilIcon />
            </button>
          )}
          {user.can_project_delete && (
            <button
              type="button"
              className={ui.icon}
              aria-label={PHRASES.projects.deleteProject(project.name)}
              onClick={() => setDialog({ type: 'projectDelete', project })}
            >
              <TrashIcon />
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-[minmax(0,1fr)_16rem]">
          <div className="min-w-0">
            <FlowCanvas
              parts={detail.parts}
              edges={detail.edges}
              partTeams={detail.part_teams}
              teamsById={teamsById}
              user={user}
              canEdit={canEdit}
              busyParts={busyParts}
              selection={activeSelection}
              onInteractionChange={setInteracting}
              onAddPart={({ x, y }) => setDialog({ type: 'partCreate', x, y })}
              onMovePart={movePart}
              onCreateEdge={createEdge}
              onDeleteEdge={deleteEdge}
              onEditPart={(part) => setDialog({ type: 'partEdit', part })}
              onDeletePart={(part) => setDialog({ type: 'partDelete', part })}
              onPlaceSelection={placeSelection}
              onChipSelect={(partId, teamId) =>
                setSelection((current) =>
                  current?.kind === 'chip' && current.partId === partId && current.teamId === teamId
                    ? null
                    : { kind: 'chip', partId, teamId },
                )
              }
              onChipRemove={removeTeam}
              onStatusChange={changeStatus}
            />
          </div>
          <div className="min-w-0 lg:sticky lg:top-3">
            <TeamPool
              departments={detail.departments}
              teams={detail.teams}
              placementCounts={placementCounts}
              canEdit={canEdit}
              selection={activeSelection}
              draggingChip={dragging?.kind === 'chip'}
              onSelect={setSelection}
            />
          </div>
        </div>

        {activeSelection && (
          <div className="sticky bottom-3 z-40 flex items-center gap-2 rounded-lg border border-blue-300 bg-blue-50 px-3 py-2 shadow">
            <span className="min-w-0 flex-1 truncate text-sm font-medium">{selectionText}</span>
            <button type="button" className={ui.secondary} onClick={() => setSelection(null)}>
              {PHRASES.board.clearSelection}
            </button>
          </div>
        )}
      </div>

      <DragOverlay>
        {dragging && (
          <div className="inline-block max-w-48 truncate rounded-full border border-blue-600 bg-white px-3 py-1.5 text-sm shadow-lg">
            {teamName(dragging.teamId)}
          </div>
        )}
      </DragOverlay>

      {renderProjectDialogs(detail.departments)}
      {(dialog?.type === 'partCreate' || dialog?.type === 'partEdit') && (
        <PartFormModal
          part={dialog.type === 'partEdit' ? dialog.part : undefined}
          onClose={() => setDialog(null)}
          onSubmit={(input) =>
            runInModal(async () => {
              if (dialog.type === 'partCreate') {
                const { part } = await api.partCreate(projectId, { ...input, pos_x: dialog.x, pos_y: dialog.y });
                applyDetail((d) => ({ ...d, parts: [...d.parts, part] }));
              } else {
                const changes: { name?: string; description?: string } = {};
                if (input.name !== dialog.part.name) changes.name = input.name;
                if (input.description !== dialog.part.description) changes.description = input.description;
                const { part } = await api.partUpdate(projectId, dialog.part.id, changes);
                applyDetail((d) => ({ ...d, parts: d.parts.map((p) => (p.id === part.id ? part : p)) }));
              }
            })
          }
        />
      )}
      {dialog?.type === 'partDelete' && (
        <ConfirmDeleteModal
          title={PHRASES.flow.deletePartTitle}
          message={PHRASES.flow.deletePartConfirm(dialog.part.name)}
          onClose={() => setDialog(null)}
          onConfirm={() =>
            runInModal(async () => {
              const partId = dialog.part.id;
              await api.partDelete(projectId, partId);
              applyDetail((d) => ({
                ...d,
                parts: d.parts.filter((p) => p.id !== partId),
                edges: d.edges.filter((e) => e.from_part_id !== partId && e.to_part_id !== partId),
                part_teams: d.part_teams.filter((pt) => pt.part_id !== partId),
              }));
            })
          }
        />
      )}
    </DndContext>
  );
}
