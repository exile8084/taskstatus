import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api, errorMessage } from '../api';
import { PHRASES } from '../phrases';
import { FEEDBACK_STATUSES, type Feedback, type FeedbackStatus, type UserDetail } from '../types';
import { ui } from '../ui';
import { usePolling } from '../usePolling';
import { ConfirmDeleteModal } from './ConfirmDeleteModal';
import { SpinIcon, TrashIcon } from './icons';
import { LoadState } from './LoadState';
import { Modal } from './Modal';
import { useToast } from './Toast';

/** 서버 검증 한도(02_TASKS 1.3) */
const MAX_TITLE = 100;
const MAX_CONTENT = 5000;
const MAX_NOTE = 5000;
/** 진행 중 요청이 있을 때만 도는 목록 폴링 주기 */
const FEEDBACK_POLL_MS = 5000;

/** 자동 처리가 아직 끝나지 않은 상태 — 이 상태가 있을 때만 폴링한다. */
const ACTIVE_STATUSES: FeedbackStatus[] = ['open', 'reviewing', 'in_progress'];
const SPINNING_STATUSES: FeedbackStatus[] = ['reviewing', 'in_progress'];
/** 비관리자가 본인 글을 지울 수 없는 상태 */
const LOCKED_STATUSES: FeedbackStatus[] = ['in_progress', 'done'];

const STATUS_BADGE: Record<FeedbackStatus, string> = {
  open: 'bg-slate-100 text-slate-700 border-slate-300',
  reviewing: 'bg-amber-50 text-amber-800 border-amber-300',
  in_progress: 'bg-blue-50 text-blue-800 border-blue-300',
  done: 'bg-green-50 text-green-800 border-green-300',
  needs_review: 'bg-red-50 text-red-700 border-red-300',
  rejected: 'bg-gray-100 text-gray-600 border-gray-300',
};

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

const displayTitle = (item: Feedback) => item.title.trim() || PHRASES.feedback.untitled;

function StatusBadge({ status }: { status: FeedbackStatus }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium ${STATUS_BADGE[status]}`}
    >
      {SPINNING_STATUSES.includes(status) && <SpinIcon className="size-3 animate-spin" />}
      {PHRASES.feedback.statusLabels[status]}
    </span>
  );
}

type Props = {
  user: UserDetail;
  onClose: () => void;
  /** 상태 변경·삭제 후 호출(검토 필요 배지 갱신) */
  onChanged: () => void;
};

/** 오류 신고·개선 요청 목록과 등록 폼. 메인 헤더 망치 버튼에서 연다. */
export function FeedbackModal({ user, onClose, onChanged }: Props) {
  const toast = useToast();
  const [items, setItems] = useState<Feedback[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState<Feedback | null>(null);

  const hasActive = !!items?.some((item) => ACTIVE_STATUSES.includes(item.status));
  const { markMutation } = usePolling(
    async (isStale) => {
      const result = await api.feedbacks();
      if (!isStale()) setItems(result.feedbacks);
    },
    { intervalMs: FEEDBACK_POLL_MS, paused: !hasActive || busy || deleting !== null },
  );

  const load = useCallback(async () => {
    setLoadError('');
    try {
      setItems((await api.feedbacks()).feedbacks);
    } catch (caught) {
      setLoadError(errorMessage(caught));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  /** 변경 요청을 감싸 진행 중 폴링 응답을 버리고, 그동안 폴링을 멈춘다. */
  const mutate = async <T,>(run: () => Promise<T>): Promise<T> => {
    markMutation();
    setBusy(true);
    try {
      return await run();
    } finally {
      setBusy(false);
    }
  };

  const created = (feedback: Feedback) => {
    setItems((list) => [feedback, ...(list ?? []).filter((item) => item.id !== feedback.id)]);
    toast(PHRASES.feedback.created);
  };

  const updated = (feedback: Feedback) => {
    setItems((list) => (list ?? []).map((item) => (item.id === feedback.id ? feedback : item)));
    toast(PHRASES.feedback.statusSaved);
    onChanged();
  };

  const canDelete = (item: Feedback) =>
    user.is_admin || (item.created_by === user.id && !LOCKED_STATUSES.includes(item.status));

  return (
    <Modal title={PHRASES.feedback.modalTitle} onClose={onClose} hideFeedback wide>
      <div className="flex min-w-0 flex-col gap-4">
        <CreateForm mutate={mutate} onCreated={created} />
        <section className="flex min-w-0 flex-col gap-2" aria-labelledby="feedback-list-title">
          <h3 id="feedback-list-title" className="flex items-baseline gap-2 text-sm font-semibold text-slate-700">
            {PHRASES.feedback.listTitle}
            {items && <span className="text-xs font-normal text-slate-500">{PHRASES.feedback.listCount(items.length)}</span>}
          </h3>
          {!items ? (
            <LoadState error={loadError} onRetry={load} />
          ) : items.length === 0 ? (
            <p className="py-4 text-center text-sm text-slate-500">{PHRASES.feedback.empty}</p>
          ) : (
            <ul className="flex min-w-0 flex-col gap-2">
              {items.map((item) => (
                <FeedbackCard
                  key={item.id}
                  item={item}
                  isAdmin={user.is_admin}
                  canDelete={canDelete(item)}
                  mutate={mutate}
                  onUpdated={updated}
                  onDelete={() => setDeleting(item)}
                />
              ))}
            </ul>
          )}
        </section>
      </div>
      {deleting && (
        <ConfirmDeleteModal
          title={PHRASES.feedback.deleteTitle}
          message={PHRASES.feedback.deleteConfirm(displayTitle(deleting))}
          hideFeedback
          onClose={() => setDeleting(null)}
          onConfirm={async () => {
            const target = deleting;
            await mutate(() => api.feedbackDelete(target.id));
            setItems((list) => (list ?? []).filter((item) => item.id !== target.id));
            setDeleting(null);
            toast(PHRASES.feedback.deleted);
            onChanged();
          }}
        />
      )}
    </Modal>
  );
}

type Mutate = <T>(run: () => Promise<T>) => Promise<T>;

function CreateForm({ mutate, onCreated }: { mutate: Mutate; onCreated: (feedback: Feedback) => void }) {
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    // PHP 동기 대기(Gemini 최대 10초 + 웹훅 1.5초) 동안 중복 제출 방지
    if (submitting || !content.trim()) return;
    setSubmitting(true);
    setError('');
    try {
      const { feedback } = await mutate(() => api.feedbackCreate(title.trim(), content.trim()));
      setTitle('');
      setContent('');
      onCreated(feedback);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form className="flex min-w-0 flex-col gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3" onSubmit={submit} noValidate>
      <h3 className="text-sm font-semibold text-slate-700">{PHRASES.feedback.formTitle}</h3>
      <label className={ui.label}>
        {PHRASES.feedback.titleLabel}
        <input
          className={ui.input}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={MAX_TITLE}
          disabled={submitting}
        />
        <span className="text-xs font-normal text-slate-500">{PHRASES.feedback.titleHint}</span>
      </label>
      <label className={ui.label}>
        {PHRASES.feedback.contentLabel}
        <textarea
          className={`${ui.input} min-h-24 resize-y`}
          value={content}
          onChange={(e) => setContent(e.target.value)}
          maxLength={MAX_CONTENT}
          placeholder={PHRASES.feedback.contentPlaceholder}
          required
          disabled={submitting}
        />
      </label>
      {error && (
        <p className={ui.error} role="alert">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {submitting && <span className="min-w-0 flex-1 text-xs text-slate-500">{PHRASES.feedback.submitHint}</span>}
        <button type="submit" className={ui.primary} disabled={submitting || !content.trim()}>
          {submitting && <SpinIcon className="size-4 animate-spin" />}
          {submitting ? PHRASES.feedback.submitting : PHRASES.feedback.submit}
        </button>
      </div>
    </form>
  );
}

type CardProps = {
  item: Feedback;
  isAdmin: boolean;
  canDelete: boolean;
  mutate: Mutate;
  onUpdated: (feedback: Feedback) => void;
  onDelete: () => void;
};

function FeedbackCard({ item, isAdmin, canDelete, mutate, onUpdated, onDelete }: CardProps) {
  const [editing, setEditing] = useState(false);
  const hasTitle = item.title.trim() !== '';

  return (
    <li className={`${ui.card} flex flex-col gap-2`}>
      <div className="flex min-w-0 flex-wrap items-start gap-x-2 gap-y-1">
        {isAdmin && <span className="shrink-0 font-mono text-xs leading-6 text-slate-500">#{item.id}</span>}
        <h4 className={`min-w-0 flex-1 break-words text-sm font-semibold leading-6 ${hasTitle ? '' : 'text-slate-400'}`}>
          {displayTitle(item)}
        </h4>
        <StatusBadge status={item.status} />
      </div>
      <p className="text-xs text-slate-500">{PHRASES.feedback.meta(item.created_by_name, formatTime(item.created_at))}</p>
      <p className="whitespace-pre-wrap break-words text-sm text-slate-800">{item.content}</p>
      {item.ai_note && (
        <div className="min-w-0 rounded-md bg-slate-50 px-3 py-2 text-xs text-slate-700">
          <span className="font-semibold">{PHRASES.feedback.aiNote}</span>
          <p className="whitespace-pre-wrap break-words">{item.ai_note}</p>
        </div>
      )}
      {item.commit_sha && (
        <p className="text-xs text-slate-500">
          {PHRASES.feedback.commit} <code className="font-mono text-slate-700">{item.commit_sha.slice(0, 7)}</code>
        </p>
      )}
      {editing ? (
        <StatusEditor
          item={item}
          mutate={mutate}
          onCancel={() => setEditing(false)}
          onSaved={(feedback) => {
            setEditing(false);
            onUpdated(feedback);
          }}
        />
      ) : (
        (isAdmin || canDelete) && (
          <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-2">
            {isAdmin && (
              <button type="button" className={ui.secondary} onClick={() => setEditing(true)}>
                {PHRASES.feedback.changeStatus}
              </button>
            )}
            {canDelete && (
              <button
                type="button"
                className={`${ui.icon} hover:text-red-600`}
                aria-label={PHRASES.feedback.deleteLabel(item.id)}
                title={PHRASES.common.delete}
                onClick={onDelete}
              >
                <TrashIcon />
              </button>
            )}
          </div>
        )
      )}
    </li>
  );
}

type EditorProps = {
  item: Feedback;
  mutate: Mutate;
  onCancel: () => void;
  onSaved: (feedback: Feedback) => void;
};

/** 관리자 전용 인라인 상태·AI 메모 편집 */
function StatusEditor({ item, mutate, onCancel, onSaved }: EditorProps) {
  const [status, setStatus] = useState<FeedbackStatus>(item.status);
  const [note, setNote] = useState(item.ai_note);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      const { feedback } = await mutate(() =>
        api.feedbackUpdateStatus({ feedback_id: item.id, status, ai_note: note }),
      );
      onSaved(feedback);
    } catch (caught) {
      setError(errorMessage(caught));
      setSaving(false);
    }
  };

  return (
    <form className="flex min-w-0 flex-col gap-2 border-t border-slate-100 pt-2" onSubmit={save} noValidate>
      <label className={ui.label}>
        {PHRASES.feedback.statusField}
        <select
          className={ui.input}
          value={status}
          onChange={(e) => setStatus(e.target.value as FeedbackStatus)}
          disabled={saving}
        >
          {FEEDBACK_STATUSES.map((value) => (
            <option key={value} value={value}>
              {PHRASES.feedback.statusLabels[value]}
            </option>
          ))}
        </select>
      </label>
      <label className={ui.label}>
        {PHRASES.feedback.aiNoteField}
        <textarea
          className={`${ui.input} min-h-20 resize-y`}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={MAX_NOTE}
          disabled={saving}
        />
      </label>
      {error && (
        <p className={ui.error} role="alert">
          {error}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className={ui.secondary} onClick={onCancel} disabled={saving}>
          {PHRASES.common.cancel}
        </button>
        <button type="submit" className={ui.primary} disabled={saving}>
          {PHRASES.common.save}
        </button>
      </div>
    </form>
  );
}
