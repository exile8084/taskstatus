import { useState } from 'react';
import type { ProjectCreateInput, ProjectUpdateInput } from '../api';
import { PHRASES } from '../phrases';
import type { DepartmentBrief, Project, UserDetail } from '../types';
import { ui } from '../ui';
import { FormModal } from './FormModal';

type Props = {
  user: UserDetail;
  departments: DepartmentBrief[];
  /** 없으면 생성 모드 */
  project?: Project;
  onClose: () => void;
  onCreate: (input: ProjectCreateInput) => Promise<void>;
  onUpdate: (changes: ProjectUpdateInput) => Promise<void>;
};

/** 프로젝트 생성·수정 모달 (부서는 생성 시에만 선택) */
export function ProjectFormModal({ user, departments, project, onClose, onCreate, onUpdate }: Props) {
  const defaultDepartment = departments.some((d) => d.id === user.department_id)
    ? user.department_id
    : (departments[0]?.id ?? 0);
  const [departmentId, setDepartmentId] = useState(project?.department_id ?? defaultDepartment);
  const [name, setName] = useState(project?.name ?? '');
  const [description, setDescription] = useState(project?.description ?? '');
  const [secret, setSecret] = useState(project?.is_secret ?? false);

  // 비관리자는 타 부서 프로젝트를 비밀로 만들 수 없다(서버 403 규칙과 동일).
  // user.department_id 는 부서 이동 직후 서버보다 오래된 값일 수 있어, 수정 모드에서도 '이미 비밀인 타 부서 프로젝트'로
  // 보일 수 있다. 이때는 기존 값을 표시만 하고 is_secret 을 보내지 않는다. 생성 모드는 false 로 고정한다.
  const secretDisabled = !user.is_admin && departmentId !== user.department_id;
  const effectiveSecret = secretDisabled ? (project?.is_secret ?? false) : secret;

  const submit = async () => {
    const trimmedName = name.trim();
    const trimmedDescription = description.trim();
    if (project) {
      const changes: ProjectUpdateInput = {};
      if (trimmedName !== project.name) changes.name = trimmedName;
      if (trimmedDescription !== project.description) changes.description = trimmedDescription;
      if (!secretDisabled && secret !== project.is_secret) changes.is_secret = secret;
      await onUpdate(changes);
    } else {
      await onCreate({
        department_id: departmentId,
        name: trimmedName,
        description: trimmedDescription,
        is_secret: effectiveSecret,
      });
    }
  };

  return (
    <FormModal
      title={project ? PHRASES.projects.editTitle : PHRASES.projects.createTitle}
      submitLabel={project ? PHRASES.common.save : PHRASES.common.create}
      disabled={!name.trim() || !departmentId}
      onClose={onClose}
      onSubmit={submit}
    >
      {!project && (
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
      )}
      <label className={ui.label}>
        {PHRASES.projects.name}
        <input className={ui.input} value={name} onChange={(e) => setName(e.target.value)} maxLength={50} autoFocus />
      </label>
      <label className={ui.label}>
        {PHRASES.projects.description}
        <textarea
          className={`${ui.input} min-h-20 resize-y`}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          maxLength={500}
        />
      </label>
      <label className={`flex items-start gap-2 text-sm ${secretDisabled ? 'text-slate-400' : 'text-slate-700'}`}>
        <input
          type="checkbox"
          className="mt-0.5 size-4 shrink-0"
          checked={effectiveSecret}
          disabled={secretDisabled}
          onChange={(e) => setSecret(e.target.checked)}
        />
        <span className="min-w-0">
          {PHRASES.projects.secret}
          {secretDisabled && <span className="block text-xs">{PHRASES.projects.secretOtherDepartment}</span>}
        </span>
      </label>
    </FormModal>
  );
}
