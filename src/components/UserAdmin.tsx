import { useState } from 'react';
import { api, type UserInput } from '../api';
import { PHRASES } from '../phrases';
import type { Department, UserDetail } from '../types';
import { digitsOnly, PIN_PATTERN, ui } from '../ui';
import { ConfirmDeleteModal } from './ConfirmDeleteModal';
import { FormError, FormModal } from './FormModal';
import { PencilIcon, TrashIcon } from './icons';

type Mutate = (task: () => Promise<unknown>) => Promise<void>;

type Props = {
  departments: Department[];
  users: UserDetail[];
  currentUserId: number;
  mutate: Mutate;
};

type Dialog = { type: 'create' } | { type: 'edit' | 'delete'; user: UserDetail } | null;

export function UserAdmin({ departments, users, currentUserId, mutate }: Props) {
  const text = PHRASES.admin.users;
  const [dialog, setDialog] = useState<Dialog>(null);
  const close = () => setDialog(null);

  return (
    <section className="flex flex-col gap-2">
      <div className="flex justify-end">
        <button
          type="button"
          className={ui.primary}
          disabled={departments.length === 0}
          onClick={() => setDialog({ type: 'create' })}
        >
          {text.add}
        </button>
      </div>
      {users.length === 0 && <p className="text-sm text-slate-500">{text.empty}</p>}
      <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {users.map((user) => (
          <li key={user.id} className={`${ui.card} flex items-center gap-2`}>
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-2">
                <span className="truncate font-medium">{user.name}</span>
                {user.is_admin && (
                  <span className="shrink-0 rounded bg-amber-100 px-1.5 text-xs text-amber-800">{text.adminBadge}</span>
                )}
              </p>
              <p className="truncate text-sm text-slate-500">{user.department_name}</p>
            </div>
            <button
              type="button"
              className={ui.icon}
              aria-label={`${user.name} ${PHRASES.common.edit}`}
              onClick={() => setDialog({ type: 'edit', user })}
            >
              <PencilIcon />
            </button>
            <button
              type="button"
              className={ui.icon}
              aria-label={`${user.name} ${PHRASES.common.delete}`}
              disabled={user.id === currentUserId}
              title={user.id === currentUserId ? PHRASES.errors.cannot_delete_self : undefined}
              onClick={() => setDialog({ type: 'delete', user })}
            >
              <TrashIcon />
            </button>
          </li>
        ))}
      </ul>

      {(dialog?.type === 'create' || dialog?.type === 'edit') && (
        <UserFormModal
          departments={departments}
          user={dialog.type === 'edit' ? dialog.user : null}
          onClose={close}
          mutate={mutate}
        />
      )}
      {dialog?.type === 'delete' && (
        <ConfirmDeleteModal
          title={text.deleteTitle}
          message={text.deleteConfirm(dialog.user.name)}
          onClose={close}
          onConfirm={async () => {
            await mutate(() => api.userDelete(dialog.user.id));
            close();
          }}
        />
      )}
    </section>
  );
}

type FormProps = {
  departments: Department[];
  user: UserDetail | null;
  mutate: Mutate;
  onClose: () => void;
};

function UserFormModal({ departments, user, mutate, onClose }: FormProps) {
  const text = PHRASES.admin.users;
  const [name, setName] = useState(user?.name ?? '');
  const [departmentId, setDepartmentId] = useState(user?.department_id ?? departments[0]?.id ?? 0);
  const [pin, setPin] = useState('');
  const [isAdmin, setIsAdmin] = useState(user?.is_admin ?? false);

  const submit = async () => {
    if ((!user || pin) && !PIN_PATTERN.test(pin)) throw new FormError(PHRASES.errors.invalid_pin);
    const trimmed = name.trim();
    if (!user) {
      await mutate(() => api.userCreate({ name: trimmed, department_id: departmentId, pin, is_admin: isAdmin }));
    } else {
      // 바뀐 항목만 전송
      const changes: UserInput = {};
      if (trimmed !== user.name) changes.name = trimmed;
      if (departmentId !== user.department_id) changes.department_id = departmentId;
      if (pin) changes.pin = pin;
      if (isAdmin !== user.is_admin) changes.is_admin = isAdmin;
      if (Object.keys(changes).length > 0) await mutate(() => api.userUpdate(user.id, changes));
    }
    onClose();
  };

  return (
    <FormModal
      title={user ? text.editTitle : text.createTitle}
      submitLabel={user ? PHRASES.common.save : PHRASES.common.create}
      disabled={!name.trim() || !departmentId || (!user && !pin)}
      onClose={onClose}
      onSubmit={submit}
    >
      <label className={ui.label}>
        {PHRASES.common.name}
        <input className={ui.input} value={name} onChange={(e) => setName(e.target.value)} maxLength={50} autoFocus />
      </label>
      <label className={ui.label}>
        {PHRASES.common.department}
        <select className={ui.input} value={departmentId} onChange={(e) => setDepartmentId(Number(e.target.value))}>
          {departments.map((department) => (
            <option key={department.id} value={department.id}>
              {department.name}
            </option>
          ))}
        </select>
      </label>
      <label className={ui.label}>
        {user ? text.resetPin : text.initialPin}
        <input
          className={ui.input}
          type="password"
          inputMode="numeric"
          maxLength={6}
          autoComplete="new-password"
          value={pin}
          onChange={(e) => setPin(digitsOnly(e.target.value))}
        />
      </label>
      <label className="flex items-center gap-2 text-sm font-medium">
        <input type="checkbox" className="size-4" checked={isAdmin} onChange={(e) => setIsAdmin(e.target.checked)} />
        {text.isAdmin}
      </label>
    </FormModal>
  );
}
