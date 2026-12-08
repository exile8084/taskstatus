import { PHRASES } from '../phrases';
import { FormModal } from './FormModal';

type Props = {
  title: string;
  message: string;
  onClose: () => void;
  onConfirm: () => Promise<void>;
  /** 헤더 망치 버튼 숨김(피드백 관련 모달 안에서 쓸 때) */
  hideFeedback?: boolean;
};

export function ConfirmDeleteModal({ title, message, onClose, onConfirm, hideFeedback }: Props) {
  return (
    <FormModal
      title={title}
      submitLabel={PHRASES.common.delete}
      danger
      onClose={onClose}
      onSubmit={onConfirm}
      hideFeedback={hideFeedback}
    >
      <p className="break-words text-sm">{message}</p>
    </FormModal>
  );
}
