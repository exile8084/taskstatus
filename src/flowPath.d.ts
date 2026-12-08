/** 화면 px 좌표 */
export type Point = { x: number; y: number };

export type EdgePathOptions = {
  /** 기본 24. to.x <= from.x + margin 이면 역방향 우회 */
  margin?: number;
  /** 기본 7 (입력 포트 원 반지름). 연결 미리보기는 0 */
  portRadius?: number;
  /** 기본 10 */
  cornerRadius?: number;
  /** 기본 16. 역방향 우회 시 포트에서 빠져나오는/들어가는 수평 길이 */
  stub?: number;
  /** 기본 16. 역방향 우회 시 카드와의 간격 */
  clearance?: number;
  /** 기본 0 */
  fromHeight?: number;
  /** 기본 0 (미리보기) */
  toHeight?: number;
  /** 분기·합류 공유 수직선. 정상 방향에서만 사용 */
  midX?: number;
  /** 기본 4. 위쪽 우회선이 이보다 작아지면 아래로 우회 */
  minY?: number;
  /** 가로막는 카드들의 세로 범위. 주면 정상 방향도 이 범위까지 벗어나 위·아래로 우회한다(direction 은 그대로). */
  avoid?: { top: number; bottom: number };
};

export type EdgePath = {
  /** M, L, Q 명령만 사용하는 SVG path */
  d: string;
  /** 경로 위의 중심점 */
  mid: Point;
  /** 코너를 둥글리기 전의 직교 꼭짓점 (첫 점 from, 끝점 = 경로 끝점) */
  points: Point[];
  direction: 'forward' | 'backward';
};

/** 출력 포트 중심 → 입력 포트 중심 직교 라운드 경로. 입력은 변경하지 않는다. */
export declare function computeEdgePath(from: Point, to: Point, options?: EdgePathOptions): EdgePath;

/** 분기·합류 그룹의 공유 수직선 x (엣지 id → x). 합류 우선, 그룹이 아닌 엣지는 제외. */
export declare function computeSharedMidX(
  edges: readonly { id: number; from: Point; to: Point }[],
  options?: { margin?: number; portRadius?: number },
): Map<number, number>;

/** 배율별 파트 카드 폭: 1 → 240, 0.75 → 180, 0.5 → 150 */
export declare function cardWidthFor(zoom: number): number;
