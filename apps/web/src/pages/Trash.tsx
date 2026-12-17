import { useNavigate, useParams } from '@tanstack/react-router';
import { RotateCcw, Trash2 } from 'lucide-react';
import { PageIcon } from '../components/PageTree';
import { t } from '../i18n';
import { usePageActions, useTrash } from '../lib/pages';
import { confirmAction } from '../lib/confirm';

export function TrashPage() {
  const { id } = useParams({ from: '/app/w/$id/papierkorb' });
  const { data } = useTrash(id);
  const { restore, purge } = usePageActions(id);
  const navigate = useNavigate();

  return (
    <div className="wrap">
      <h1 className="h1">{t.trash.title}</h1>
      <p className="sub">{t.trash.sub}</p>
      {data && data.length === 0 && (
        <div className="empty" style={{ marginTop: 24 }}>
          <Trash2 aria-hidden />
          <b>{t.trash.empty}</b>
          <p>{t.trash.sub}</p>
        </div>
      )}
      {data && data.length > 0 && (
        <div className="scroll" style={{ marginTop: 20 }}>
          <table>
            <thead>
              <tr>
                <th>{t.members.name}</th>
                <th>{t.trash.deleted}</th>
                <th>{t.trash.purge}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data.map((p) => (
                <tr key={p.id}>
                  <td>
                    <span className="cell-title">
                      <PageIcon icon={p.icon} />
                      {p.title || t.wiki.untitled}
                    </span>
                  </td>
                  <td className="muted">
                    {t.time.dateTime(new Date(p.deletedAt))}
                    {p.deletedBy ? ` ${t.trash.by} ${p.deletedBy}` : ''}
                  </td>
                  <td className="muted">{t.time.date(new Date(p.purgeAt))}</td>
                  <td>
                    <span className="row-actions">
                      <button
                        className="btn sm"
                        onClick={async () => {
                          await restore.mutateAsync(p.id);
                          await navigate({
                            to: '/w/$id/seite/$pageId',
                            params: { id, pageId: p.id },
                          });
                        }}
                      >
                        <RotateCcw size={14} />
                        {t.trash.restore}
                      </button>
                      <button
                        className="btn sm danger"
                        onClick={async () => {
                          const ok = await confirmAction({
                            title: t.confirm.purge,
                            text: t.trash.confirm,
                            confirm: t.trash.remove,
                            danger: true,
                          });
                          if (ok) purge.mutate(p.id);
                        }}
                      >
                        <Trash2 size={14} />
                        {t.trash.remove}
                      </button>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
