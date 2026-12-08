import { createContext, useContext } from 'react';
import type { UserDetail } from '../types';

export type FeedbackContextValue = {
  user: UserDetail;
  /** 관리자에게만 의미 있는 값. 비관리자는 항상 0. */
  needsReviewCount: number;
  /** 피드백 목록·등록 모달을 연다(메인 헤더 망치 버튼). */
  openFeedback: () => void;
  /** 빠른 신고 모달을 연다(모달 헤더 망치 버튼). */
  openQuickReport: (modalName: string) => void;
};

/** 로그인 사용자에게만 App 이 값을 제공한다. 비로그인 상태에서는 null. */
export const FeedbackContext = createContext<FeedbackContextValue | null>(null);

export const useFeedback = () => useContext(FeedbackContext);
