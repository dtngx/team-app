import { t } from '../../i18n';

/** Fortschritt als Balken mit „2/5“. */
export function Progress({ done, total }: { done: number; total: number }) {
  return (
    <span
      className={`progress${done === total ? ' full' : ''}`}
      title={t.tasks.progress(done, total)}
    >
      <span className="progress-bar">
        <span style={{ width: `${total ? (done / total) * 100 : 0}%` }} />
      </span>
      <span className="progress-num">
        {done}/{total}
      </span>
    </span>
  );
}
