import type { SnippetDto } from '@team-app/shared';
import { Link, useParams } from '@tanstack/react-router';
import { Copy, Lock, Plus, Search, TextQuote, Users } from 'lucide-react';
import { useState } from 'react';
import { OwnerAvatar, SnippetBadge } from '../components/Snippets';
import { t } from '../i18n';
import { errorText } from '../lib/api';
import { useMe } from '../lib/queries';
import {
  fetchSnippetContent,
  matchSnippets,
  openSnippetDialog,
  useShareSnippet,
  useSnippets,
} from '../lib/snippets';
import { ago } from '../lib/time';
import { toast } from '../lib/toast';
import { copyText } from '../lib/polyfills';

type Filter = 'all' | 'mine' | 'team';

/** Übersicht der Snippets: eigene und im Team geteilte. */
export function SnippetsPage() {
  const { id } = useParams({ from: '/app/w/$id/snippets' });
  const { data: me } = useMe();
  const { data, isLoading } = useSnippets();
  const [filter, setFilter] = useState<Filter>('all');
  const [q, setQ] = useState('');
  const share = useShareSnippet();

  const inWs = (data ?? []).filter((s) => s.workspaceId === id);
  const shown = matchSnippets(
    inWs.filter((s) =>
      filter === 'mine' ? s.owner?.id === me?.user.id : filter === 'team' ? s.shared : true,
    ),
    q,
  );
  const count = (f: Filter) =>
    f === 'all'
      ? inWs.length
      : inWs.filter((s) => (f === 'mine' ? s.owner?.id === me?.user.id : s.shared)).length;

  const copy = async (s: SnippetDto) => {
    try {
      const c = await fetchSnippetContent(s.id);
      await copyText(c.text);
      toast(t.snippets.copied, undefined, 2000);
    } catch (e) {
      toast(errorText(e));
    }
  };
  const toggleShare = (s: SnippetDto) =>
    share.mutate(
      { id: s.id, shared: !s.shared },
      {
        onSuccess: () =>
          toast(s.shared ? t.snippets.nowPrivate : t.snippets.nowShared, undefined, 2500),
        onError: (e) => toast(errorText(e)),
      },
    );

  return (
    <div className="wrap snip-page">
      <div className="h2-row" style={{ alignItems: 'flex-start' }}>
        <div>
          <h1 className="h1">{t.snippets.title}</h1>
          <p className="sub">{t.snippets.sub}</p>
        </div>
        <button className="btn primary sm" onClick={() => openSnippetDialog({ workspaceId: id })}>
          <Plus size={14} />
          {t.snippets.new}
        </button>
      </div>

      <div className="snip-bar">
        <div className="snip-tabs" role="tablist">
          {(['all', 'mine', 'team'] as const).map((f) => (
            <button
              key={f}
              role="tab"
              aria-selected={filter === f}
              className={filter === f ? 'on' : ''}
              onClick={() => setFilter(f)}
            >
              {f === 'all' ? t.snippets.all : f === 'mine' ? t.snippets.mine : t.snippets.team}
              <span className="snip-count">{count(f)}</span>
            </button>
          ))}
        </div>
        <label className="snip-search">
          <Search size={14} aria-hidden />
          <input
            value={q}
            placeholder={t.snippets.search}
            aria-label={t.snippets.search}
            onChange={(e) => setQ(e.target.value)}
          />
        </label>
      </div>

      {!isLoading && shown.length === 0 && (
        <div className="snip-none">
          <TextQuote size={20} aria-hidden />
          <span>{q ? t.snippets.none : t.snippets.empty}</span>
        </div>
      )}

      <div className="snip-grid">
        {shown.map((s) => {
          const mine = s.owner?.id === me?.user.id;
          return (
            <div key={s.id} className="snip-card">
              <Link
                to="/w/$id/seite/$pageId"
                params={{ id: s.workspaceId, pageId: s.id }}
                className="snip-card-link"
              >
                <span className="snip-card-head">
                  <TextQuote size={14} aria-hidden />
                  <b>{s.title || t.snippets.untitled}</b>
                </span>
                <span className="snip-card-text">{s.text || '…'}</span>
                <span className="snip-card-foot">
                  <OwnerAvatar owner={s.owner} />
                  <span className="snip-card-who" title={ago(s.updatedAt)}>
                    {s.owner?.name ?? '–'}
                  </span>
                  <SnippetBadge shared={s.shared} />
                </span>
              </Link>
              <span className="snip-card-actions">
                <button
                  className="icon-btn sm"
                  title={t.snippets.copy}
                  aria-label={t.snippets.copy}
                  onClick={() => void copy(s)}
                >
                  <Copy />
                </button>
                {mine && (
                  <button
                    className="icon-btn sm"
                    title={s.shared ? t.snippets.unshare : t.snippets.share}
                    aria-label={s.shared ? t.snippets.unshare : t.snippets.share}
                    onClick={() => toggleShare(s)}
                  >
                    {s.shared ? <Lock /> : <Users />}
                  </button>
                )}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
