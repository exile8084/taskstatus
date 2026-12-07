import { PHRASES } from '../phrases';
import { ui } from '../ui';
import { HammerButton } from './HammerButton';
import { CloseIcon } from './icons';

export function ModalHeader({ title, titleId, onClose }: { title: string; titleId?: string; onClose: () => void }) {
  return (
    <div className="flex items-center gap-1 border-b border-slate-200 px-4 py-2">
      <h2 id={titleId} className="min-w-0 flex-1 truncate text-base font-semibold">
        {title}
      </h2>
      <HammerButton slot="modal" />
      <button type="button" className={ui.icon} aria-label={PHRASES.common.close} onClick={onClose}>
        <CloseIcon />
      </button>
    </div>
  );
}
