import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, ApiRequestError, errorMessage, setUnauthorizedHandler } from './api';
import { AdminView } from './components/AdminView';
import { FeedbackContext, type FeedbackContextValue } from './components/FeedbackContext';
import { FeedbackModal } from './components/FeedbackModal';
import { Header, type View } from './components/Header';
import { LoadState } from './components/LoadState';
import { LoginView } from './components/LoginView';
import { PinChangeModal } from './components/PinChangeModal';
import { ProjectView } from './components/ProjectView';
import { QuickReportModal } from './components/QuickReportModal';
import { TeamBoard } from './components/TeamBoard';
import { useToast } from './components/Toast';
import type { UserDetail } from './types';

export function App() {
  const toast = useToast();
  // undefined: 확인 중, null: 로그아웃 상태
  const [user, setUser] = useState<UserDetail | null | undefined>(undefined);
  const [bootError, setBootError] = useState('');
  const [view, setView] = useState<View>('projects');
  const [pinOpen, setPinOpen] = useState(false);
  // 관리자에게만 의미 있는 '검토 필요' 피드백 수(비관리자는 항상 0)
  const [needsReviewCount, setNeedsReviewCount] = useState(0);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  // 빠른 신고 대상 모달 이름. null 이면 닫힘.
  const [quickReport, setQuickReport] = useState<string | null>(null);

  const signOutLocally = useCallback(() => {
    setUser(null);
    setView('projects');
    setPinOpen(false);
    setNeedsReviewCount(0);
    setFeedbackOpen(false);
    setQuickReport(null);
  }, []);

  const boot = useCallback(async () => {
    setBootError('');
    try {
      const result = await api.me();
      setUser(result.user);
      setNeedsReviewCount(result.user.is_admin ? Number(result.needsReviewCount) || 0 : 0);
    } catch (caught) {
      if (caught instanceof ApiRequestError && caught.status === 401) setUser(null);
      else setBootError(errorMessage(caught));
    }
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(signOutLocally);
    void boot();
    return () => setUnauthorizedHandler(null);
  }, [boot, signOutLocally]);

  /** 관리자가 바꾼 이름·부서·권한과 검토 필요 수를 반영. 실패해도 현재 화면은 유지(401은 전역 처리). */
  const refreshMe = useCallback(async () => {
    try {
      const { user: latest, needsReviewCount: count } = await api.me();
      setUser((current) => (current ? latest : current));
      setNeedsReviewCount(latest.is_admin ? Number(count) || 0 : 0);
    } catch {
      // 다음 요청에서 다시 확인된다.
    }
  }, []);

  const logout = async () => {
    try {
      await api.logout();
      signOutLocally();
    } catch (caught) {
      toast(errorMessage(caught), 'error');
    }
  };

  const feedbackValue = useMemo<FeedbackContextValue | null>(
    () =>
      user
        ? {
            user,
            needsReviewCount,
            openFeedback: () => setFeedbackOpen(true),
            openQuickReport: (modalName: string) => setQuickReport(modalName),
          }
        : null,
    [user, needsReviewCount],
  );

  if (user === undefined) return <LoadState error={bootError} onRetry={boot} />;
  if (user === null)
    return (
      <LoginView
        onLogin={(next) => {
          setUser(next);
          // login 응답에는 검토 필요 수가 없으므로 me 로 보충한다.
          if (next.is_admin) void refreshMe();
        }}
      />
    );

  const activeView: View = view === 'admin' && !user.is_admin ? 'projects' : view;

  return (
    <FeedbackContext.Provider value={feedbackValue}>
      <Header
        user={user}
        view={activeView}
        onViewChange={(next) => {
          setView(next);
          void refreshMe();
        }}
        onChangePin={() => setPinOpen(true)}
        onLogout={() => void logout()}
      />
      <main className="mx-auto w-full max-w-6xl px-3 py-3">
        {activeView === 'admin' ? (
          <AdminView currentUserId={user.id} onSelfChanged={refreshMe} />
        ) : activeView === 'board' ? (
          <TeamBoard user={user} onForbidden={refreshMe} />
        ) : (
          <ProjectView user={user} onForbidden={refreshMe} />
        )}
      </main>
      {pinOpen && <PinChangeModal onClose={() => setPinOpen(false)} />}
      {feedbackOpen && (
        <FeedbackModal
          user={user}
          onClose={() => {
            setFeedbackOpen(false);
            void refreshMe();
          }}
          onChanged={() => void refreshMe()}
        />
      )}
      {quickReport !== null && <QuickReportModal modalName={quickReport} onClose={() => setQuickReport(null)} />}
    </FeedbackContext.Provider>
  );
}
