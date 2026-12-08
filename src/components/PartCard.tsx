import { useDroppable } from '@dnd-kit/core';
import { useLayoutEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react';
import { cardWidthFor } from '../flowPath';
import { aggregatePartStatus, type PartTeamStatus } from '../partStatus';
import { canChangePartTeamStatus } from '../permissions';
import { PHRASES } from '../phrases';
import type { Part, PartTeam, TeamBrief, UserDetail } from '../types';
import { STATUS_PART, ui } from '../ui';
import { GripIcon, LinkIcon, PencilIcon, TrashIcon } from './icons';
import { PartTeamChip } from './PartTeamChip';
import type { TeamSelection } from './TeamPool';

/** 노드 드래그 핸들에 연결할 Pointer Events 처리기 */
export type HandlePointerHandlers = {
  onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerMove: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerUp: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerCancel: (event: ReactPointerEvent<HTMLElement>) => void;
};

type Props = {
  part: Part;
  /** 캔버스 화면 px */
  x: number;
  y: number;
  /** 배율: 카드 폭·여백·표시 항목만 바꾸고 글자 크기는 유지 */
  zoom: number;
  partTeams: PartTeam[];
  teamsById: Map<number, TeamBrief>;
  user: UserDetail;
  canEdit: boolean;
  busy: boolean;
  moving: boolean;
  selection: TeamSelection;
  /** 연결 모드 출발 파트 id (보조 UX) */
  connectFrom: number | null;
  handleHandlers: HandlePointerHandlers;
  portHandlers: HandlePointerHandlers;
  onHeight: (height: number) => void;
  onEdit: () => void;
  onDelete: () => void;
  onConnectStart: () => void;
  onConnectTarget: () => void;
  onPlaceSelection: () => void;
  onChipSelect: (teamId: number) => void;
  onChipRemove: (teamId: number) => void;
  onStatusChange: (teamId: number, status: PartTeamStatus) => void;
};

export function PartCard(props: Props) {
  const { part, x, y, zoom, partTeams, teamsById, user, canEdit, busy, moving, selection, connectFrom } = props;
  const { setNodeRef, isOver } = useDroppable({ id: `part-${part.id}`, data: { partId: part.id }, disabled: !canEdit });
  const element = useRef<HTMLElement | null>(null);
  const onHeight = useRef(props.onHeight);
  onHeight.current = props.onHeight;

  // 포트(카드 좌우 중앙) 좌표 계산을 위해 실측 높이(화면 px)를 알린다. 배율에 따라 폭이 바뀌면 높이도 다시 알린다.
  useLayoutEffect(() => {
    const node = element.current;
    if (!node) return;
    onHeight.current(node.offsetHeight);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => onHeight.current(node.offsetHeight));
    observer.observe(node, { box: 'border-box' });
    return () => observer.disconnect();
  }, []);

  const compact = zoom < 1;
  const showDescription = zoom > 0.5;
  const status = aggregatePartStatus(partTeams.map((item) => item.status));
  const isConnectSource = connectFrom === part.id;
  const inConnectMode = connectFrom !== null;
  const selectedTeamId = selection?.teamId;
  const alreadyHasSelected = selectedTeamId !== undefined && partTeams.some((item) => item.team_id === selectedTeamId);
  const selectionFromHere = selection?.kind === 'chip' && selection.partId === part.id;

  return (
    <article
      ref={(node) => {
        element.current = node;
        setNodeRef(node);
      }}
      data-part-id={part.id}
      style={{ left: x, top: y, width: cardWidthFor(zoom) }}
      className={`absolute flex flex-col rounded-lg border-2 shadow-sm ${compact ? 'gap-1 p-1' : 'gap-2 p-2'} ${STATUS_PART[status]} ${
        isOver ? 'ring-2 ring-blue-500' : ''
      } ${isConnectSource ? 'ring-2 ring-violet-500' : ''} ${moving ? 'z-20 shadow-lg' : 'z-10'} has-[[role=menu]]:z-30`}
    >
      {/* 포트 원 중심은 카드 좌우 바깥 테두리(border 2px 감안)에 맞춘다. */}
      {/* 입력 포트 (왼쪽 중앙) */}
      <span
        className="absolute -left-[9px] top-1/2 size-3.5 -translate-y-1/2 rounded-full border-2 border-slate-500 bg-white"
        data-input-port={part.id}
        aria-label={PHRASES.flow.inputPort(part.name)}
        role="img"
      />
      {/* 출력 포트 (오른쪽 중앙) — 끌어서 다른 카드에 놓으면 연결 */}
      {canEdit ? (
        <span
          {...props.portHandlers}
          role="button"
          aria-label={PHRASES.flow.outputPort(part.name)}
          title={PHRASES.flow.outputPort(part.name)}
          className="absolute -right-3.5 top-1/2 flex size-6 -translate-y-1/2 cursor-crosshair touch-none items-center justify-center"
        >
          <span className="size-3.5 rounded-full border-2 border-slate-600 bg-slate-600" />
        </span>
      ) : (
        <span className="absolute -right-[9px] top-1/2 size-3.5 -translate-y-1/2 rounded-full border-2 border-slate-500 bg-slate-500" />
      )}

      {/* 좁은 카드에서는 버튼 줄 아래에 제목을 전체 폭으로 둔다. */}
      <div className={`flex items-start gap-1 ${compact ? 'flex-wrap' : ''}`}>
        {canEdit && (
          <span
            {...props.handleHandlers}
            role="button"
            aria-label={PHRASES.flow.dragHandle(part.name)}
            title={PHRASES.flow.dragHandle(part.name)}
            className={`${compact ? '' : '-ml-1 '}inline-flex size-8 shrink-0 cursor-grab touch-none items-center justify-center rounded-md text-slate-400 hover:bg-white/70 active:cursor-grabbing`}
          >
            <GripIcon />
          </span>
        )}
        <div className={`min-w-0 ${compact ? 'order-last basis-full px-1' : 'flex-1 pt-1'}`}>
          <h3 className="break-words text-sm font-semibold leading-snug" title={PHRASES.status[status]}>
            {part.name}
          </h3>
          {showDescription && part.description && (
            <p className="line-clamp-2 break-words text-xs text-slate-500" title={part.description}>
              {part.description}
            </p>
          )}
        </div>
        {canEdit && (
          <>
            <button type="button" className={`${ui.icon} size-7 ${compact ? 'ml-auto' : ''}`} aria-label={PHRASES.flow.editPart(part.name)} onClick={props.onEdit}>
              <PencilIcon />
            </button>
            <button type="button" className={`${ui.icon} size-7`} aria-label={PHRASES.flow.deletePart(part.name)} onClick={props.onDelete}>
              <TrashIcon />
            </button>
          </>
        )}
      </div>

      {partTeams.length === 0 ? (
        <p className="text-xs text-slate-400">{PHRASES.flow.noTeams}</p>
      ) : (
        <ul className="flex flex-wrap gap-1">
          {partTeams.map((item) => {
            const team = teamsById.get(item.team_id);
            return (
              <PartTeamChip
                key={item.team_id}
                partTeam={item}
                team={team}
                canEdit={canEdit}
                canChangeStatus={team ? canChangePartTeamStatus(user, team) : user.is_admin}
                selected={selection?.kind === 'chip' && selection.partId === part.id && selection.teamId === item.team_id}
                busy={busy}
                onSelect={() => props.onChipSelect(item.team_id)}
                onRemove={() => props.onChipRemove(item.team_id)}
                onStatusChange={(next) => props.onStatusChange(item.team_id, next)}
              />
            );
          })}
        </ul>
      )}

      {canEdit && selection && !selectionFromHere && (
        <button
          type="button"
          className={`${ui.primary} min-h-8 py-1`}
          disabled={busy || alreadyHasSelected}
          onClick={props.onPlaceSelection}
        >
          {alreadyHasSelected
            ? PHRASES.flow.alreadyPlaced
            : selection.kind === 'pool'
              ? PHRASES.flow.placeHere
              : PHRASES.flow.moveHere}
        </button>
      )}

      {canEdit && inConnectMode && !isConnectSource && (
        <button type="button" className={`${ui.primary} min-h-8 bg-violet-600 py-1 hover:bg-violet-700`} onClick={props.onConnectTarget}>
          {PHRASES.flow.connectTarget}
        </button>
      )}

      {canEdit && !inConnectMode && (
        <button
          type="button"
          className={`${ui.secondary} min-h-8 self-end py-1 text-xs`}
          aria-label={PHRASES.flow.connectFrom(part.name)}
          onClick={props.onConnectStart}
        >
          <LinkIcon />
          {PHRASES.flow.connect}
        </button>
      )}
    </article>
  );
}
