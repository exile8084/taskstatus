import { PHRASES } from '../phrases';
import { ui } from '../ui';
import { HammerButton } from './HammerButton';
import { CloseIcon } from './icons';

type Props = {
  title: string;
  titleId?: string;
  onClose: () => void;
  /** 피드백 관련 모달 자신에는 망치 버튼을 숨긴다. */
  hideFeedback?: boolean;
};

export function ModalHeader({ title, titleId, onClose, hideFeedback = false }: Props) {
  return (
    <div className="flex items-center gap-1 border-b border-slate-200 px-4 py-2">
      <h2 id={titleId} className="min-w-0 flex-1 truncate text-base font-semibold">
        {title}
      </h2>
      {!hideFeedback && <HammerButton slot="modal" modalName={title} />}
      <button type="button" className={ui.icon} aria-label={PHRASES.common.close} onClick={onClose}>
        <CloseIcon />
      </button>
    </div>
  );
}
