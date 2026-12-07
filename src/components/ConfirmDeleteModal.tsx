import { PHRASES } from '../phrases';
import { FormModal } from './FormModal';

type Props = { title: string; message: string; onClose: () => void; onConfirm: () => Promise<void> };

export function ConfirmDeleteModal({ title, message, onClose, onConfirm }: Props) {
  return (
    <FormModal title={title} submitLabel={PHRASES.common.delete} danger onClose={onClose} onSubmit={onConfirm}>
      <p className="text-sm">{message}</p>
    </FormModal>
  );
}
