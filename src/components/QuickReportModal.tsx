import { useState } from 'react';
import { api } from '../api';
import { PHRASES } from '../phrases';
import { ui } from '../ui';
import { FormError, FormModal } from './FormModal';
import { useToast } from './Toast';

/** 서버 content 최대 길이(02_TASKS 1.3) */
const MAX_CONTENT = 5000;

type ReportType = 'bug' | 'improvement';
const REPORT_TYPES: ReportType[] = ['bug', 'improvement'];

/** 모달 헤더 망치 버튼에서 여는 빠른 신고. 제목은 비워 AI가 만들게 하고, 원래 모달은 그대로 둔다. */
export function QuickReportModal({ modalName, onClose }: { modalName: string; onClose: () => void }) {
  const toast = useToast();
  const [type, setType] = useState<ReportType>('bug');
  const [content, setContent] = useState('');

  const prefix = `[${PHRASES.feedback.types[type]} - ${modalName}]\n`;
  const maxLength = Math.max(1, MAX_CONTENT - prefix.length);

  const submit = async () => {
    const body = content.trim();
    if (!body) throw new FormError(PHRASES.errors.validation_error);
    await api.feedbackCreate('', prefix + body);
    toast(PHRASES.feedback.quickSent);
    onClose();
  };

  return (
    <FormModal
      title={PHRASES.feedback.quickTitle}
      submitLabel={PHRASES.feedback.submit}
      busyLabel={PHRASES.feedback.submitting}
      disabled={!content.trim()}
      onClose={onClose}
      onSubmit={submit}
      hideFeedback
    >
      <fieldset className="flex min-w-0 flex-col gap-1">
        <legend className="mb-1 text-sm font-medium text-slate-700">{PHRASES.feedback.typeLabel}</legend>
        <div className="flex flex-wrap gap-2">
          {REPORT_TYPES.map((item) => (
            <label
              key={item}
              className={`${ui.tab} cursor-pointer ${type === item ? ui.tabActive : ui.tabIdle} has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-blue-400`}
            >
              <input
                type="radio"
                name="quick-report-type"
                className="sr-only"
                value={item}
                checked={type === item}
                onChange={() => setType(item)}
              />
              {PHRASES.feedback.types[item]}
            </label>
          ))}
        </div>
      </fieldset>
      {modalName && <p className="break-words text-sm text-slate-500">{PHRASES.feedback.targetModal(modalName)}</p>}
      <label className={ui.label}>
        {PHRASES.feedback.quickContentLabel}
        <textarea
          className={`${ui.input} min-h-28 resize-y`}
          value={content}
          onChange={(e) => setContent(e.target.value)}
          maxLength={maxLength}
          placeholder={PHRASES.feedback.quickContentPlaceholder}
          autoFocus
        />
      </label>
      <p className="text-xs text-slate-500">{PHRASES.feedback.submitHint}</p>
    </FormModal>
  );
}
