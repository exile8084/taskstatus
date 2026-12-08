import { useCallback, useEffect, useRef } from 'react';

/**
 * 폴링 콜백. 응답을 받은 뒤 `isStale()`이 true면 그 사이 사용자 변경 요청이 있었으므로 결과를 버린다.
 * 실패는 조용히 무시된다(401은 api.ts 전역 처리).
 */
/** 공통 폴링 주기 (02_TASKS 1.1 고정값) */
export const POLL_INTERVAL_MS = 7000;

export type PollCallback = (isStale: () => boolean) => Promise<void>;

type Options = {
  intervalMs: number;
  /** 드래그·모달·노드 이동·변경 요청 진행 중이면 true — 해당 주기를 건너뛴다. */
  paused: boolean;
};

/**
 * 주기적 조용한 갱신.
 * - `document.hidden` 동안 중단, 다시 보이면 즉시 1회 실행
 * - 이전 폴링이 끝나지 않았으면 건너뜀(in-flight 가드)
 * - `paused`면 건너뜀
 * - 반환하는 `markMutation()`을 변경 요청 직전에 호출하면 진행 중인 폴링 응답을 버린다(세대 카운터)
 */
export function usePolling(callback: PollCallback, { intervalMs, paused }: Options) {
  const callbackRef = useRef(callback);
  callbackRef.current = callback;
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const inFlight = useRef(false);
  const generation = useRef(0);

  const markMutation = useCallback(() => {
    generation.current += 1;
  }, []);

  useEffect(() => {
    let disposed = false;

    const run = async () => {
      if (disposed || inFlight.current || pausedRef.current || document.hidden) return;
      inFlight.current = true;
      const startedAt = generation.current;
      try {
        await callbackRef.current(() => disposed || generation.current !== startedAt || pausedRef.current);
      } catch {
        // 조용히 무시 — 다음 주기에 다시 시도한다.
      } finally {
        inFlight.current = false;
      }
    };

    const timer = window.setInterval(() => void run(), intervalMs);
    const onVisibility = () => {
      if (!document.hidden) void run();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      disposed = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [intervalMs]);

  return { markMutation };
}
