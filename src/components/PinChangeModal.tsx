import { useState } from 'react';
import { api } from '../api';
import { PHRASES } from '../phrases';
import { digitsOnly, PIN_PATTERN, ui } from '../ui';
import { FormError, FormModal } from './FormModal';
import { useToast } from './Toast';

export function PinChangeModal({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');

  const submit = async () => {
    if (!PIN_PATTERN.test(next)) throw new FormError(PHRASES.errors.invalid_pin);
    if (next !== confirm) throw new FormError(PHRASES.pin.mismatch);
    await api.changePin(current, next);
    toast(PHRASES.pin.done);
    onClose();
  };

  const fields = [
    { label: PHRASES.pin.current, value: current, set: setCurrent, autoComplete: 'current-password' },
    { label: PHRASES.pin.next, value: next, set: setNext, autoComplete: 'new-password' },
    { label: PHRASES.pin.confirm, value: confirm, set: setConfirm, autoComplete: 'new-password' },
  ];

  return (
    <FormModal
      title={PHRASES.pin.title}
      submitLabel={PHRASES.common.save}
      disabled={!current || !next || !confirm}
      onClose={onClose}
      onSubmit={submit}
    >
      {fields.map((field, index) => (
        <label key={field.label} className={ui.label}>
          {field.label}
          <input
            className={ui.input}
            type="password"
            inputMode="numeric"
            maxLength={6}
            autoComplete={field.autoComplete}
            value={field.value}
            onChange={(e) => field.set(digitsOnly(e.target.value))}
            autoFocus={index === 0}
          />
        </label>
      ))}
    </FormModal>
  );
}
