import { useState } from 'react';
import { PHRASES } from '../phrases';
import type { Part } from '../types';
import { ui } from '../ui';
import { FormModal } from './FormModal';

type Props = {
  /** 없으면 생성 모드 */
  part?: Part;
  onClose: () => void;
  onSubmit: (input: { name: string; description: string }) => Promise<void>;
};

/** 파트 생성·수정 모달 */
export function PartFormModal({ part, onClose, onSubmit }: Props) {
  const [name, setName] = useState(part?.name ?? '');
  const [description, setDescription] = useState(part?.description ?? '');
  return (
    <FormModal
      title={part ? PHRASES.flow.editPartTitle : PHRASES.flow.createPartTitle}
      submitLabel={part ? PHRASES.common.save : PHRASES.common.create}
      disabled={!name.trim()}
      onClose={onClose}
      onSubmit={() => onSubmit({ name: name.trim(), description: description.trim() })}
    >
      <label className={ui.label}>
        {PHRASES.flow.partName}
        <input className={ui.input} value={name} onChange={(e) => setName(e.target.value)} maxLength={50} autoFocus />
      </label>
      <label className={ui.label}>
        {PHRASES.flow.partDescription}
        <textarea
          className={`${ui.input} min-h-20 resize-y`}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          maxLength={500}
        />
      </label>
    </FormModal>
  );
}
