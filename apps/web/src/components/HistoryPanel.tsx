import type { PageDto, PageVersionDetailDto } from '@team-app/shared';
import { useQuery } from '@tanstack/react-query';
import { RotateCcw, X } from 'lucide-react';
import { useState } from 'react';
import { Preview } from '../editor/Preview';
import { t } from '../i18n';
import { errorText } from '../lib/api';
import { fetchVersion, snapshotVersion, useVersions } from '../lib/pages';
import { toast } from '../lib/toast';
import { Dialog } from './Dialog';

/** Verlauf einer Seite: Versionen ansehen und wiederherstellen. */
export function HistoryPanel(props: {
  page: PageDto;
  canRestore: boolean;
  onClose: () => void;
  onRestore: (v: PageVersionDetailDto) => void;
}) {
  const { data: versions } = useVersions(props.page.id);
  const [selected, setSelected] = useState<string | null>(null);
  const { data: detail } = useQuery({
    queryKey: ['version', selected],
    queryFn: () => fetchVersion(props.page.id, selected!),
    enabled: Boolean(selected),
    staleTime: Infinity,
  });
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);

  /* Erst den aktuellen Stand sichern, dann wiederherstellen. */
  const restore = async () => {
    if (!detail || busy) return;
    setBusy(true);
    try {
      await snapshotVersion(props.page.id, detail.id);
      props.onRestore(detail);
      setConfirm(false);
    } catch (e) {
      toast(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <aside className="side-panel" aria-label={t.history.title}>
      <div className="side-panel-head">
        <b>{t.history.title}</b>
        <button className="icon-btn" title={t.history.close} onClick={props.onClose}>
          <X />
        </button>
      </div>
      {versions && versions.length === 0 && <p className="muted pad">{t.history.empty}</p>}
      <ul className="versions">
        {versions?.map((v) => (
          <li key={v.id}>
            <button
              className={selected === v.id ? 'on' : undefined}
              onClick={() => setSelected(v.id)}
            >
              <span>{t.time.dateTime(new Date(v.createdAt))}</span>
              {v.restoredFrom && (
                <small className="version-note">
                  <RotateCcw />
                  {t.history.beforeRestore(t.time.dateTime(new Date(v.restoredFrom)))}
                </small>
              )}
              <small>{v.authors.join(', ')}</small>
            </button>
          </li>
        ))}
      </ul>
      {detail && selected && (
        <div className="version-preview">
          {props.canRestore && (
            <button className="btn primary wide" onClick={() => setConfirm(true)}>
              {t.history.restore}
            </button>
          )}
          <h3 className="preview-title">{detail.title || t.wiki.untitled}</h3>
          <Preview content={detail.content} />
        </div>
      )}
      {confirm && detail && (
        <Dialog
          title={t.history.confirmTitle}
          onClose={() => !busy && setConfirm(false)}
          foot={
            <>
              <button className="btn ghost" disabled={busy} onClick={() => setConfirm(false)}>
                {t.history.cancel}
              </button>
              <button
                className="btn primary"
                disabled={busy}
                autoFocus
                onClick={() => void restore()}
              >
                {t.history.confirmOk}
              </button>
            </>
          }
        >
          <p className="confirm-text">
            {t.history.confirmText(
              t.time.dateTime(new Date(detail.createdAt)),
              detail.authors.join(', '),
            )}
          </p>
          <p className="confirm-text muted">{t.history.confirmKeep}</p>
        </Dialog>
      )}
    </aside>
  );
}
