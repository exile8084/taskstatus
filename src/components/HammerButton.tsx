import { PHRASES } from '../phrases';
import { ui } from '../ui';
import { useFeedback } from './FeedbackContext';
import { HammerIcon } from './icons';

type Props = {
  slot: 'header' | 'modal';
  /** slot="modal" 일 때 빠른 신고에 함께 적을 모달 이름 */
  modalName?: string;
};

/** 공통 피드백 버튼. 헤더는 목록·등록 모달, 모달 헤더는 빠른 신고 모달을 연다. 비로그인이면 렌더하지 않는다. */
export function HammerButton({ slot, modalName = '' }: Props) {
  const feedback = useFeedback();
  if (!feedback) return null;

  const count = slot === 'header' && feedback.user.is_admin ? feedback.needsReviewCount : 0;
  const label = count > 0 ? `${PHRASES.feedback.buttonLabel} (${PHRASES.feedback.badgeLabel(count)})` : PHRASES.feedback.buttonLabel;

  return (
    <button
      type="button"
      className={`${ui.icon} relative`}
      data-feedback-slot={slot}
      aria-label={label}
      title={label}
      onClick={() => (slot === 'header' ? feedback.openFeedback() : feedback.openQuickReport(modalName))}
    >
      <HammerIcon />
      {count > 0 && (
        <span
          className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-bold leading-none text-white"
          aria-hidden="true"
        >
          {count > 9 ? '9+' : count}
        </span>
      )}
    </button>
  );
}
