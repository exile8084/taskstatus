import { PHRASES } from '../phrases';
import { ui } from '../ui';

export function LoadState({ error, onRetry }: { error: string; onRetry: () => void }) {
  if (!error) return <p className="p-6 text-center text-sm text-slate-500">{PHRASES.common.loading}</p>;
  return (
    <div className="flex flex-col items-center gap-3 p-6">
      <p className={ui.error} role="alert">
        {error}
      </p>
      <button type="button" className={ui.secondary} onClick={onRetry}>
        {PHRASES.common.retry}
      </button>
    </div>
  );
}
