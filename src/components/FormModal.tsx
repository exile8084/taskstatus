import { useState, type FormEvent, type ReactNode } from 'react';
import { errorMessage } from '../api';
import { PHRASES } from '../phrases';
import { ui } from '../ui';
import { Modal } from './Modal';

/** 클라이언트 사전 검증 오류 */
export class FormError extends Error {}

type Props = {
  title: string;
  submitLabel: string;
  danger?: boolean;
  disabled?: boolean;
  onClose: () => void;
  /** 성공하면 호출한 쪽에서 모달을 닫는다. 실패(throw)하면 모달 안에 오류를 표시한다. */
  onSubmit: () => Promise<void>;
  children: ReactNode;
  /** 헤더 망치 버튼 숨김(피드백 관련 모달) */
  hideFeedback?: boolean;
  /** 제출 중 버튼 문구(없으면 submitLabel 유지) */
  busyLabel?: string;
};

export function FormModal({ title, submitLabel, danger, disabled, onClose, onSubmit, children, hideFeedback, busyLabel }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || disabled) return;
    setBusy(true);
    setError('');
    try {
      await onSubmit();
    } catch (caught) {
      setError(caught instanceof FormError ? caught.message : errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={title} onClose={onClose} hideFeedback={hideFeedback}>
      <form className="flex flex-col gap-3" onSubmit={submit} noValidate>
        {children}
        {error && (
          <p className={ui.error} role="alert">
            {error}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className={ui.secondary} onClick={onClose}>
            {PHRASES.common.cancel}
          </button>
          <button type="submit" className={danger ? ui.danger : ui.primary} disabled={busy || disabled}>
            {busy && busyLabel ? busyLabel : submitLabel}
          </button>
        </div>
      </form>
    </Modal>
  );
}
