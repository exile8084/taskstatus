import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ModalHeader } from './ModalHeader';

type StackEntry = { close: () => void };

/**
 * 열린 모달 스택(마운트 순서). Escape 는 전역 리스너 하나가 맨 위 모달 1개에만 전달한다.
 * 모달마다 리스너를 두면 위 모달이 닫히며 커밋된 뒤 아래 모달 리스너가 자신을 맨 위로 보고 함께 닫힐 수 있어 단일 리스너로 처리한다.
 */
const modalStack: StackEntry[] = [];

function onStackKeyDown(event: KeyboardEvent) {
  if (event.key !== 'Escape' || event.isComposing) return;
  const top = modalStack[modalStack.length - 1];
  if (top) top.close();
}

function pushModal(entry: StackEntry) {
  if (modalStack.length === 0) window.addEventListener('keydown', onStackKeyDown);
  modalStack.push(entry);
}

function removeModal(entry: StackEntry) {
  const index = modalStack.indexOf(entry);
  if (index >= 0) modalStack.splice(index, 1);
  if (modalStack.length === 0) window.removeEventListener('keydown', onStackKeyDown);
}

type Props = {
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** 헤더의 망치 버튼을 숨긴다(피드백 관련 모달). */
  hideFeedback?: boolean;
  /** 넓은 패널(목록형 모달) */
  wide?: boolean;
};

export function Modal({ title, onClose, children, hideFeedback = false, wide = false }: Props) {
  const titleId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  // 열리는 시점의 스택 깊이. 나중에 연 모달일수록 위에 그린다(Toast z-[60] 보다는 아래).
  const [depth] = useState(() => Math.min(modalStack.length, 9));
  // 첫 렌더 시점(autoFocus 적용 전)의 포커스 = 모달을 연 요소
  const [opener] = useState(() => (document.activeElement instanceof HTMLElement ? document.activeElement : null));

  useEffect(() => {
    const previousFocus = opener;
    // autoFocus 대상이 없으면 패널로 포커스를 옮긴다.
    if (!panel.current?.contains(document.activeElement)) panel.current?.focus();
    const entry: StackEntry = { close: () => close.current() };
    pushModal(entry);
    return () => {
      removeModal(entry);
      // 하위 모달(또는 연 버튼)로 포커스를 되돌린다.
      if (previousFocus && previousFocus.isConnected) previousFocus.focus();
    };
  }, [opener]);

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3"
      style={{ zIndex: 50 + depth }}
      data-modal-depth={depth}
    >
      <div
        ref={panel}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={`max-h-[90dvh] w-full ${wide ? 'max-w-2xl' : 'max-w-md'} overflow-y-auto rounded-lg bg-white shadow-xl outline-none`}
      >
        <ModalHeader title={title} titleId={titleId} onClose={onClose} hideFeedback={hideFeedback} />
        <div className="p-4">{children}</div>
      </div>
    </div>,
    document.body,
  );
}
