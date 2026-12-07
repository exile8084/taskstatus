import { PHRASES } from '../phrases';
import { ui } from '../ui';
import { HammerIcon } from './icons';
import { useToast } from './Toast';

/** 공통 피드백 버튼 자리. /setup-feedback 에서 data-feedback-slot 위치에 연결한다. */
export function HammerButton({ slot }: { slot: 'header' | 'modal' }) {
  const toast = useToast();
  return (
    <button
      type="button"
      className={ui.icon}
      data-feedback-slot={slot}
      aria-label={PHRASES.feedback.buttonLabel}
      title={PHRASES.feedback.buttonLabel}
      onClick={() => toast(PHRASES.feedback.comingSoon)}
    >
      <HammerIcon />
    </button>
  );
}
