import { useCallback, useEffect, useState } from 'react';
import { api, ApiRequestError, errorMessage, setUnauthorizedHandler } from './api';
import { AdminView } from './components/AdminView';
import { Header, type View } from './components/Header';
import { LoadState } from './components/LoadState';
import { LoginView } from './components/LoginView';
import { PinChangeModal } from './components/PinChangeModal';
import { TeamBoard } from './components/TeamBoard';
import { useToast } from './components/Toast';
import type { UserDetail } from './types';

export function App() {
  const toast = useToast();
  // undefined: 확인 중, null: 로그아웃 상태
  const [user, setUser] = useState<UserDetail | null | undefined>(undefined);
  const [bootError, setBootError] = useState('');
  const [view, setView] = useState<View>('board');
  const [pinOpen, setPinOpen] = useState(false);

  const signOutLocally = useCallback(() => {
    setUser(null);
    setView('board');
    setPinOpen(false);
  }, []);

  const boot = useCallback(async () => {
    setBootError('');
    try {
      setUser((await api.me()).user);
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

  /** 관리자가 바꾼 이름·부서·권한을 반영. 실패해도 현재 화면은 유지(401은 전역 처리). */
  const refreshMe = useCallback(async () => {
    try {
      const { user: latest } = await api.me();
      setUser((current) => (current ? latest : current));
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

  if (user === undefined) return <LoadState error={bootError} onRetry={boot} />;
  if (user === null) return <LoginView onLogin={setUser} />;

  const activeView: View = user.is_admin ? view : 'board';

  return (
    <>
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
        ) : (
          <TeamBoard user={user} onForbidden={refreshMe} />
        )}
      </main>
      {pinOpen && <PinChangeModal onClose={() => setPinOpen(false)} />}
    </>
  );
}
