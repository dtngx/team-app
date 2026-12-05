import type { PageDto, PageVersionDetailDto } from '@team-app/shared';
import { useQuery } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { useState } from 'react';
import { Preview } from '../editor/Preview';
import { t } from '../i18n';
import { fetchVersion, useVersions } from '../lib/pages';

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
              <small>{v.authors.join(', ')}</small>
            </button>
          </li>
        ))}
      </ul>
      {detail && selected && (
        <div className="version-preview">
          {props.canRestore && (
            <button className="btn primary wide" onClick={() => props.onRestore(detail)}>
              {t.history.restore}
            </button>
          )}
          <h3 className="preview-title">{detail.title || t.wiki.untitled}</h3>
          <Preview content={detail.content} />
        </div>
      )}
    </aside>
  );
}
