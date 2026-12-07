import { useState } from 'react';
import { ui } from '../ui';
import { FormModal } from './FormModal';

type Props = {
  title: string;
  label: string;
  submitLabel: string;
  initialName?: string;
  onClose: () => void;
  onSubmit: (name: string) => Promise<void>;
};

/** 이름 하나를 입력받는 모달 (부서·팀 생성/이름 수정 공용) */
export function NameModal({ title, label, submitLabel, initialName = '', onClose, onSubmit }: Props) {
  const [name, setName] = useState(initialName);
  return (
    <FormModal
      title={title}
      submitLabel={submitLabel}
      disabled={!name.trim()}
      onClose={onClose}
      onSubmit={() => onSubmit(name.trim())}
    >
      <label className={ui.label}>
        {label}
        <input className={ui.input} value={name} onChange={(e) => setName(e.target.value)} maxLength={50} autoFocus />
      </label>
    </FormModal>
  );
}
