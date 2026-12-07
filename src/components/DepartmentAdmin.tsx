import { useState } from 'react';
import { api } from '../api';
import { PHRASES } from '../phrases';
import type { Department } from '../types';
import { ui } from '../ui';
import { ConfirmDeleteModal } from './ConfirmDeleteModal';
import { PencilIcon, TrashIcon } from './icons';
import { NameModal } from './NameModal';

type Props = {
  departments: Department[];
  mutate: (task: () => Promise<unknown>) => Promise<void>;
};

type Dialog = { type: 'create' } | { type: 'edit' | 'delete'; department: Department } | null;

export function DepartmentAdmin({ departments, mutate }: Props) {
  const text = PHRASES.admin.departments;
  const [dialog, setDialog] = useState<Dialog>(null);
  const close = () => setDialog(null);

  return (
    <section className="flex flex-col gap-2">
      <div className="flex justify-end">
        <button type="button" className={ui.primary} onClick={() => setDialog({ type: 'create' })}>
          {text.add}
        </button>
      </div>
      {departments.length === 0 && <p className="text-sm text-slate-500">{text.empty}</p>}
      <ul className="flex flex-col gap-2">
        {departments.map((department) => (
          <li key={department.id} className={`${ui.card} flex items-center gap-2`}>
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">{department.name}</p>
              <p className="text-sm text-slate-500">{text.counts(department.user_count, department.team_count)}</p>
            </div>
            <button
              type="button"
              className={ui.icon}
              aria-label={`${department.name} ${PHRASES.common.edit}`}
              onClick={() => setDialog({ type: 'edit', department })}
            >
              <PencilIcon />
            </button>
            <button
              type="button"
              className={ui.icon}
              aria-label={`${department.name} ${PHRASES.common.delete}`}
              onClick={() => setDialog({ type: 'delete', department })}
            >
              <TrashIcon />
            </button>
          </li>
        ))}
      </ul>

      {dialog?.type === 'create' && (
        <NameModal
          title={text.createTitle}
          label={PHRASES.common.name}
          submitLabel={PHRASES.common.create}
          onClose={close}
          onSubmit={async (name) => {
            await mutate(() => api.departmentCreate(name));
            close();
          }}
        />
      )}
      {dialog?.type === 'edit' && (
        <NameModal
          title={text.editTitle}
          label={PHRASES.common.name}
          submitLabel={PHRASES.common.save}
          initialName={dialog.department.name}
          onClose={close}
          onSubmit={async (name) => {
            await mutate(() => api.departmentUpdate(dialog.department.id, name));
            close();
          }}
        />
      )}
      {dialog?.type === 'delete' && (
        <ConfirmDeleteModal
          title={text.deleteTitle}
          message={text.deleteConfirm(dialog.department.name)}
          onClose={close}
          onConfirm={async () => {
            await mutate(() => api.departmentDelete(dialog.department.id));
            close();
          }}
        />
      )}
    </section>
  );
}
