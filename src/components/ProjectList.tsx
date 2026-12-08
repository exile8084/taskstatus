import { PHRASES } from '../phrases';
import type { DepartmentBrief, Project, UserDetail } from '../types';
import { ui } from '../ui';
import { LockIcon, PencilIcon, TrashIcon } from './icons';

type Props = {
  user: UserDetail;
  departments: DepartmentBrief[];
  projects: Project[];
  onOpen: (project: Project) => void;
  onCreate: () => void;
  onEdit: (project: Project) => void;
  onDelete: (project: Project) => void;
};

/** 부서별 그룹 프로젝트 목록 (서버가 열람 가능한 프로젝트만 내려준다) */
export function ProjectList({ user, departments, projects, onOpen, onCreate, onEdit, onDelete }: Props) {
  const groups = departments
    .map((department) => ({ department, items: projects.filter((p) => p.department_id === department.id) }))
    .filter((group) => group.items.length > 0);

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-lg font-semibold">{PHRASES.projects.listTitle}</h2>
        {user.can_project_create && departments.length > 0 && (
          <button type="button" className={`${ui.primary} ml-auto`} onClick={onCreate}>
            {PHRASES.projects.add}
          </button>
        )}
      </div>

      {groups.length === 0 && <p className="text-sm text-slate-500">{PHRASES.projects.empty}</p>}

      {groups.map(({ department, items }) => (
        <section key={department.id} className="flex min-w-0 flex-col gap-2">
          <h3 className="text-sm font-semibold text-slate-600">{department.name}</h3>
          <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {items.map((project) => (
              <li key={project.id} className={`${ui.card} flex min-w-0 items-start gap-1`}>
                <button
                  type="button"
                  className="min-w-0 flex-1 rounded-md text-left hover:bg-slate-50"
                  aria-label={PHRASES.projects.open(project.name)}
                  onClick={() => onOpen(project)}
                >
                  <span className="flex min-w-0 items-center gap-1">
                    {project.is_secret && <LockIcon className="size-4 shrink-0 text-amber-600" />}
                    <span className="truncate font-semibold">{project.name}</span>
                    {project.is_secret && (
                      <span className="shrink-0 rounded-full bg-amber-100 px-1.5 text-xs text-amber-800">
                        {PHRASES.projects.secretBadge}
                      </span>
                    )}
                  </span>
                  {project.description && (
                    <span className="mt-0.5 line-clamp-2 block break-words text-sm text-slate-500">
                      {project.description}
                    </span>
                  )}
                  <span className="mt-1 block text-xs text-slate-400">{PHRASES.projects.partCount(project.part_count)}</span>
                </button>
                {user.can_project_edit && (
                  <button
                    type="button"
                    className={ui.icon}
                    aria-label={PHRASES.projects.editProject(project.name)}
                    onClick={() => onEdit(project)}
                  >
                    <PencilIcon />
                  </button>
                )}
                {user.can_project_delete && (
                  <button
                    type="button"
                    className={ui.icon}
                    aria-label={PHRASES.projects.deleteProject(project.name)}
                    onClick={() => onDelete(project)}
                  >
                    <TrashIcon />
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
