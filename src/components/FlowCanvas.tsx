import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { cardWidthFor, computeEdgePath, computeSharedMidX, type EdgePath, type Point } from '../flowPath';
import type { PartTeamStatus } from '../partStatus';
import { PHRASES } from '../phrases';
import type { Part, PartEdge, PartTeam, TeamBrief, UserDetail } from '../types';
import { ui } from '../ui';
import { TrashIcon } from './icons';
import { PartCard, type HandlePointerHandlers } from './PartCard';
import { StatusLegend } from './StatusLegend';
import type { TeamSelection } from './TeamPool';

const ZOOMS = [0.5, 0.75, 1] as const;
const COORD_MAX = 20000;
const DEFAULT_CARD_HEIGHT = 120;
/** 포트 높이 차가 이 이하면 같은 줄로 본다. */
const SAME_ROW_DY = 8;
const DETOUR_CLEARANCE = 16;
/** 가로 구간이 겹치는 우회선끼리의 간격 */
const DETOUR_GAP = 12;

/** 저장 좌표: 100% 기준 정수 픽셀, 0~20000 범위로 정리 */
const clampCoord = (value: number) => Math.min(COORD_MAX, Math.max(0, Math.round(value)));

type Props = {
  parts: Part[];
  edges: PartEdge[];
  partTeams: PartTeam[];
  teamsById: Map<number, TeamBrief>;
  user: UserDetail;
  canEdit: boolean;
  busyParts: ReadonlySet<number>;
  selection: TeamSelection;
  /** 노드 이동·연결 끌기 중이면 true (폴링 일시 중지용) */
  onInteractionChange: (active: boolean) => void;
  onAddPart: (position: Point) => void;
  onMovePart: (partId: number, x: number, y: number) => void;
  onCreateEdge: (fromPartId: number, toPartId: number) => void;
  onDeleteEdge: (edgeId: number) => void;
  onEditPart: (part: Part) => void;
  onDeletePart: (part: Part) => void;
  onPlaceSelection: (partId: number) => void;
  onChipSelect: (partId: number, teamId: number) => void;
  onChipRemove: (partId: number, teamId: number) => void;
  onStatusChange: (partId: number, teamId: number, status: PartTeamStatus) => void;
};

/**
 * 커스텀 작업 흐름 캔버스: 절대 위치 파트 카드 + SVG 엣지.
 * 팬은 스크롤. 배율은 노드 위치(저장 좌표 × zoom)와 카드 폭으로만 표현하고 글자 크기는 그대로 둔다.
 * 저장 좌표(pos_x·pos_y, moving)만 100% 기준이고 포트·SVG·연결 끌기는 모두 화면 px.
 * 노드 이동은 핸들의 Pointer Events, 연결은 출력 포트 끌기 또는 "연결" 버튼.
 */
export function FlowCanvas(props: Props) {
  const { parts, edges, partTeams, teamsById, user, canEdit, busyParts, selection } = props;
  const scroller = useRef<HTMLDivElement>(null);
  const surface = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState<number>(1);
  const [heights, setHeights] = useState<Record<number, number>>({});
  const [moving, setMoving] = useState<{ partId: number; x: number; y: number } | null>(null);
  const moveStart = useRef<{ partId: number; pointerId: number; offsetX: number; offsetY: number; origX: number; origY: number } | null>(null);
  const [linking, setLinking] = useState<{ fromId: number; x: number; y: number } | null>(null);
  const linkPointer = useRef<number | null>(null);
  const [connectFrom, setConnectFrom] = useState<number | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<number | null>(null);

  const onInteraction = useRef(props.onInteractionChange);
  onInteraction.current = props.onInteractionChange;
  const interacting = moving !== null || linking !== null;
  useEffect(() => {
    onInteraction.current(interacting);
  }, [interacting]);
  useEffect(() => () => onInteraction.current(false), []);

  // 연결 모드는 Esc 로 취소
  useEffect(() => {
    if (connectFrom === null) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setConnectFrom(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [connectFrom]);

  // 삭제된 파트·엣지에 대한 로컬 상태 정리
  const partsById = useMemo(() => new Map(parts.map((part) => [part.id, part])), [parts]);
  const activeConnectFrom = connectFrom !== null && partsById.has(connectFrom) ? connectFrom : null;
  const activeEdgeId = selectedEdgeId !== null && edges.some((edge) => edge.id === selectedEdgeId) ? selectedEdgeId : null;

  /** 저장 좌표(100% 기준) */
  const positionOf = (part: Part): Point =>
    moving?.partId === part.id ? { x: moving.x, y: moving.y } : { x: part.pos_x, y: part.pos_y };
  const screenOf = (part: Part): Point => {
    const p = positionOf(part);
    return { x: p.x * zoom, y: p.y * zoom };
  };
  const cardWidth = cardWidthFor(zoom);
  const heightOf = (partId: number) => heights[partId] ?? DEFAULT_CARD_HEIGHT;
  const outPort = (part: Part): Point => {
    const p = screenOf(part);
    return { x: p.x + cardWidth, y: p.y + heightOf(part.id) / 2 };
  };
  const inPort = (part: Part): Point => {
    const p = screenOf(part);
    return { x: p.x, y: p.y + heightOf(part.id) / 2 };
  };

  /**
   * 정상 방향 연결을 가로막는 제3의 카드들이 차지하는 세로 범위.
   * 같은 줄이면 가로 구간에 걸친 카드, 높이 차가 더 크면 두 포트 사이에 통째로 놓여 양쪽 포트 높이를 모두 덮는 카드.
   */
  const blockedRange = (source: Part, target: Part, from: Point, to: Point) => {
    if (computeEdgePath(from, to).direction !== 'forward') return undefined;
    const sameRow = Math.abs(from.y - to.y) <= SAME_ROW_DY;
    const blockers = parts.flatMap((part) => {
      if (part.id === source.id || part.id === target.id) return [];
      const p = screenOf(part);
      const bottom = p.y + heightOf(part.id);
      const top = Math.min(from.y, to.y);
      const low = Math.max(from.y, to.y);
      const blocks = sameRow
        ? p.x < to.x && p.x + cardWidth > from.x && p.y <= low && bottom >= top
        : p.x >= from.x && p.x + cardWidth <= to.x && p.y <= top && bottom >= low;
      return blocks ? [{ top: p.y, bottom }] : [];
    });
    if (blockers.length === 0) return undefined;
    return { top: Math.min(...blockers.map((b) => b.top)), bottom: Math.max(...blockers.map((b) => b.bottom)) };
  };

  const links = edges.flatMap((edge) => {
    const source = partsById.get(edge.from_part_id);
    const target = partsById.get(edge.to_part_id);
    if (!source || !target) return [];
    const from = outPort(source);
    const to = inPort(target);
    return [{ id: edge.id, source, target, from, to, avoid: blockedRange(source, target, from, to) }];
  });
  const pathOptions = (link: (typeof links)[number]) => ({
    fromHeight: heightOf(link.source.id),
    toHeight: heightOf(link.target.id),
  });

  // 우회 연결: 짧은 것부터 놓고, 가로 구간이 겹치면 더 바깥 줄을 써서 서로 가리지 않게 한다.
  const detours = new Map<number, EdgePath>();
  const collides = (a: EdgePath, b: EdgePath) =>
    Math.abs(a.mid.y - b.mid.y) < DETOUR_GAP &&
    Math.min(Math.max(a.points[1].x, a.points[4].x), Math.max(b.points[1].x, b.points[4].x)) >
      Math.max(Math.min(a.points[1].x, a.points[4].x), Math.min(b.points[1].x, b.points[4].x));
  const blocked = links.filter((link) => link.avoid).sort((a, b) => a.to.x - a.from.x - (b.to.x - b.from.x) || a.id - b.id);
  for (const link of blocked) {
    let clearance = DETOUR_CLEARANCE;
    let path = computeEdgePath(link.from, link.to, { ...pathOptions(link), avoid: link.avoid, clearance });
    while ([...detours.values()].some((other) => collides(other, path))) {
      clearance += DETOUR_GAP;
      path = computeEdgePath(link.from, link.to, { ...pathOptions(link), avoid: link.avoid, clearance });
    }
    detours.set(link.id, path);
  }

  // 우회 연결은 분기·합류 공유 수직선 계산에서 제외한다.
  const sharedMidX = computeSharedMidX(links.filter((link) => !link.avoid));
  const routes = links.map((link) => ({
    ...link,
    path: detours.get(link.id) ?? computeEdgePath(link.from, link.to, { ...pathOptions(link), midX: sharedMidX.get(link.id) }),
  }));

  // 캔버스 크기(화면 px): 모든 카드(실측 폭·높이)와 연결선 우회 구간을 포함
  let right = 0;
  let bottom = 0;
  for (const part of parts) {
    const p = screenOf(part);
    right = Math.max(right, p.x + cardWidth);
    bottom = Math.max(bottom, p.y + heightOf(part.id));
  }
  for (const { path } of routes) {
    for (const point of path.points) {
      right = Math.max(right, point.x);
      bottom = Math.max(bottom, point.y);
    }
  }
  const width = Math.max(1200 * zoom, right + 80);
  const height = Math.max(800 * zoom, bottom + 120);

  /** 포인터 위치 → 캔버스 화면 px */
  const toSurface = (event: { clientX: number; clientY: number }): Point => {
    const rect = surface.current!.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };

  const isPrimary = (event: ReactPointerEvent) => event.isPrimary && (event.pointerType !== 'mouse' || event.button === 0);

  /** 노드 드래그 핸들 Pointer Events */
  const handleHandlers = (part: Part): HandlePointerHandlers => ({
    onPointerDown: (event) => {
      if (!isPrimary(event) || moveStart.current) return;
      event.preventDefault();
      event.stopPropagation();
      event.currentTarget.setPointerCapture(event.pointerId);
      const p = toSurface(event);
      moveStart.current = {
        partId: part.id,
        pointerId: event.pointerId,
        offsetX: p.x / zoom - part.pos_x,
        offsetY: p.y / zoom - part.pos_y,
        origX: part.pos_x,
        origY: part.pos_y,
      };
      setSelectedEdgeId(null);
      setMoving({ partId: part.id, x: part.pos_x, y: part.pos_y });
    },
    onPointerMove: (event) => {
      const start = moveStart.current;
      if (!start || start.pointerId !== event.pointerId) return;
      const p = toSurface(event);
      setMoving({ partId: start.partId, x: clampCoord(p.x / zoom - start.offsetX), y: clampCoord(p.y / zoom - start.offsetY) });
    },
    onPointerUp: (event) => {
      const start = moveStart.current;
      if (!start || start.pointerId !== event.pointerId) return;
      moveStart.current = null;
      if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
      const p = toSurface(event);
      const x = clampCoord(p.x / zoom - start.offsetX);
      const y = clampCoord(p.y / zoom - start.offsetY);
      if (x !== start.origX || y !== start.origY) props.onMovePart(start.partId, x, y);
      setMoving(null);
    },
    onPointerCancel: (event) => {
      if (moveStart.current?.pointerId !== event.pointerId) return;
      moveStart.current = null;
      setMoving(null);
    },
  });

  /** 출력 포트 끌기 → 다른 카드에 놓아 연결 */
  const portHandlers = (part: Part): HandlePointerHandlers => ({
    onPointerDown: (event) => {
      if (!isPrimary(event) || linkPointer.current !== null) return;
      event.preventDefault();
      event.stopPropagation();
      event.currentTarget.setPointerCapture(event.pointerId);
      linkPointer.current = event.pointerId;
      setSelectedEdgeId(null);
      setLinking({ fromId: part.id, ...toSurface(event) });
    },
    onPointerMove: (event) => {
      if (linkPointer.current !== event.pointerId) return;
      setLinking({ fromId: part.id, ...toSurface(event) });
    },
    onPointerUp: (event) => {
      if (linkPointer.current !== event.pointerId) return;
      linkPointer.current = null;
      if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
      setLinking(null);
      const target = document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-part-id]');
      const toId = target ? Number(target.getAttribute('data-part-id')) : NaN;
      // 출발 카드 위에서 놓은 경우는 단순 클릭으로 보고 무시
      if (Number.isInteger(toId) && toId > 0 && toId !== part.id) props.onCreateEdge(part.id, toId);
    },
    onPointerCancel: (event) => {
      if (linkPointer.current !== event.pointerId) return;
      linkPointer.current = null;
      setLinking(null);
    },
  });

  const addPart = () => {
    const box = scroller.current;
    const base = box ? { x: box.scrollLeft / zoom + 40, y: box.scrollTop / zoom + 40 } : { x: 40, y: 40 };
    // 같은 자리에 겹치지 않도록 살짝 비켜 놓는다.
    let { x, y } = base;
    while (parts.some((part) => Math.abs(part.pos_x - x) < 24 && Math.abs(part.pos_y - y) < 24)) {
      x += 32;
      y += 32;
    }
    props.onAddPart({ x: clampCoord(x), y: clampCoord(y) });
  };

  // 긴 연결부터 그려 겹친 구간에서 짧은 연결도 누를 수 있게 하고, 선택한 연결은 마지막에 그려 맨 위에 보이게 한다.
  const lengthOf = (points: Point[]) =>
    points.slice(1).reduce((sum, p, i) => sum + Math.abs(p.x - points[i].x) + Math.abs(p.y - points[i].y), 0);
  const drawOrder = [...routes].sort(
    (a, b) => Number(a.id === activeEdgeId) - Number(b.id === activeEdgeId) || lengthOf(b.path.points) - lengthOf(a.path.points),
  );
  const selectedRoute = routes.find((route) => route.id === activeEdgeId);
  const linkingFrom = linking ? partsById.get(linking.fromId) : undefined;
  const connectSource = activeConnectFrom !== null ? partsById.get(activeConnectFrom) : undefined;

  return (
    <section className="flex min-w-0 flex-col gap-2">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <StatusLegend />
        <div className="ml-auto flex items-center gap-1" role="group" aria-label={PHRASES.flow.zoom}>
          {ZOOMS.map((level) => (
            <button
              key={level}
              type="button"
              className={`${ui.tab} px-2 py-1 text-xs ${zoom === level ? ui.tabActive : ui.tabIdle}`}
              aria-pressed={zoom === level}
              onClick={() => setZoom(level)}
            >
              {PHRASES.flow.zoomLevel(level * 100)}
            </button>
          ))}
        </div>
        {canEdit && (
          <button type="button" className={ui.primary} onClick={addPart}>
            {PHRASES.flow.addPart}
          </button>
        )}
      </div>

      {canEdit && connectSource && (
        <div className="flex items-center gap-2 rounded-lg border border-violet-300 bg-violet-50 px-3 py-2">
          <span className="min-w-0 flex-1 text-sm font-medium">{PHRASES.flow.connectMode(connectSource.name)}</span>
          <button type="button" className={ui.secondary} onClick={() => setConnectFrom(null)}>
            {PHRASES.common.cancel}
          </button>
        </div>
      )}

      <div
        ref={scroller}
        data-flow-viewport // 팀 드롭 판정이 보이는 영역을 계산할 때 참조 (ProjectView)
        className="relative h-[60dvh] min-h-80 w-full overflow-auto rounded-lg border border-slate-200 bg-slate-50"
        role="region"
        aria-label={PHRASES.flow.canvasLabel}
      >
        {/* ml-6(24px): x=0 카드로 들어가는 우회선·화살촉이 그려질 왼쪽 여백. 좌표 원점은 surface 라 저장값과 무관하다. */}
        <div
          ref={surface}
          className="relative ml-6 bg-[radial-gradient(circle,#cbd5e1_1px,transparent_1px)] [background-size:24px_24px]"
          style={{ width, height }}
          onPointerDown={(event) => {
            if (event.target === event.currentTarget) setSelectedEdgeId(null);
          }}
        >
          <svg className="pointer-events-none absolute left-0 top-0 overflow-visible" width={width} height={height} aria-hidden={edges.length === 0}>
            <defs>
              <marker
                id="flow-arrow"
                viewBox="0 0 10 10"
                refX="10"
                refY="5"
                markerWidth="10"
                markerHeight="10"
                markerUnits="userSpaceOnUse"
                orient="auto"
              >
                <path d="M 0 0 L 10 5 L 0 10 z" fill="#475569" />
              </marker>
              <marker
                id="flow-arrow-active"
                viewBox="0 0 10 10"
                refX="10"
                refY="5"
                markerWidth="10"
                markerHeight="10"
                markerUnits="userSpaceOnUse"
                orient="auto"
              >
                <path d="M 0 0 L 10 5 L 0 10 z" fill="#dc2626" />
              </marker>
            </defs>
            {drawOrder.map(({ id, source, target, path: { d } }) => {
              const active = id === activeEdgeId;
              return (
                <g key={id}>
                  <path
                    d={d}
                    fill="none"
                    stroke={active ? '#dc2626' : '#475569'}
                    strokeWidth={active ? 3 : 2}
                    markerEnd={active ? 'url(#flow-arrow-active)' : 'url(#flow-arrow)'}
                  />
                  {canEdit && (
                    <path
                      d={d}
                      fill="none"
                      stroke="transparent"
                      strokeWidth={14}
                      style={{ pointerEvents: 'stroke', cursor: 'pointer' }}
                      role="button"
                      aria-label={PHRASES.flow.edgeLabel(source.name, target.name)}
                      onClick={() => setSelectedEdgeId(active ? null : id)}
                    />
                  )}
                </g>
              );
            })}
            {linking && linkingFrom && (
              <path
                d={
                  computeEdgePath(outPort(linkingFrom), { x: linking.x, y: linking.y }, {
                    portRadius: 0,
                    fromHeight: heightOf(linkingFrom.id),
                  }).d
                }
                fill="none"
                stroke="#7c3aed"
                strokeWidth={2}
                strokeDasharray="6 4"
                markerEnd="url(#flow-arrow)"
              />
            )}
          </svg>

          {parts.map((part) => {
            const p = screenOf(part);
            return (
              <PartCard
                key={part.id}
                part={part}
                x={p.x}
                y={p.y}
                zoom={zoom}
                partTeams={partTeams.filter((item) => item.part_id === part.id)}
                teamsById={teamsById}
                user={user}
                canEdit={canEdit}
                busy={busyParts.has(part.id)}
                moving={moving?.partId === part.id}
                selection={selection}
                connectFrom={activeConnectFrom}
                handleHandlers={handleHandlers(part)}
                portHandlers={portHandlers(part)}
                onHeight={(h) => setHeights((current) => (current[part.id] === h ? current : { ...current, [part.id]: h }))}
                onEdit={() => props.onEditPart(part)}
                onDelete={() => props.onDeletePart(part)}
                onConnectStart={() => {
                  setSelectedEdgeId(null);
                  setConnectFrom(part.id);
                }}
                onConnectTarget={() => {
                  if (activeConnectFrom !== null) props.onCreateEdge(activeConnectFrom, part.id);
                  setConnectFrom(null);
                }}
                onPlaceSelection={() => props.onPlaceSelection(part.id)}
                onChipSelect={(teamId) => props.onChipSelect(part.id, teamId)}
                onChipRemove={(teamId) => props.onChipRemove(part.id, teamId)}
                onStatusChange={(teamId, status) => props.onStatusChange(part.id, teamId, status)}
              />
            );
          })}

          {canEdit && selectedRoute && (
            <button
              type="button"
              className={`${ui.danger} absolute z-30 -translate-x-1/2 -translate-y-1/2 shadow`}
              style={{ left: selectedRoute.path.mid.x, top: selectedRoute.path.mid.y }}
              onClick={() => {
                setSelectedEdgeId(null);
                props.onDeleteEdge(selectedRoute.id);
              }}
            >
              <TrashIcon />
              {PHRASES.flow.deleteEdge}
            </button>
          )}

          {parts.length === 0 && (
            <p className="absolute left-6 top-6 text-sm text-slate-500">{PHRASES.flow.noParts}</p>
          )}
        </div>
      </div>
    </section>
  );
}
