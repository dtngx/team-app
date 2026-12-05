import { Link } from '@tanstack/react-router';
import { AtSign, Table2 } from 'lucide-react';
import { t } from '../i18n';
import { PageIcon } from '../lib/icons';
import { useBacklinks } from '../lib/mentions';
import { ago } from '../lib/time';
import { usePageWs } from './Mention';

/** „Erwähnt in“: Seiten und Einträge, die diese Seite erwähnen oder verlinken. */
export function Backlinks({ pageId }: { pageId: string }) {
  const { data = [] } = useBacklinks(pageId);
  const wsFor = usePageWs();
  if (!data.length) return null;
  return (
    <section className="backlinks">
      <h2 className="comments-title">
        <AtSign size={14} />
        {t.mention.backlinks}
        <span className="count">{data.length}</span>
      </h2>
      <ul>
        {data.map((b) => (
          <li key={b.id}>
            <Link
              to="/w/$id/seite/$pageId"
              params={{ id: wsFor(b.workspaceId), pageId: b.id }}
              className="backlink"
            >
              <PageIcon icon={b.icon} size={15} />
              <span className="backlink-title">{b.title || t.db.untitled}</span>
              {b.database && (
                <span className="backlink-db">
                  <Table2 size={12} />
                  {b.database}
                </span>
              )}
              <span className="backlink-via">
                {b.via ? t.mention.inField(b.via) : t.mention.inText}
              </span>
              <time dateTime={b.updatedAt}>{ago(b.updatedAt)}</time>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
