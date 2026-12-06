import type { SnippetDto, SnippetScope } from '@team-app/shared';
import { Link, useParams } from '@tanstack/react-router';
import { Copy, Plus, Search, TextQuote } from 'lucide-react';
import { useState } from 'react';
import { OwnerAvatar, ScopeButton, SnippetBadge } from '../components/Snippets';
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

type Filter = 'all' | 'mine' | 'workspace' | 'instance';
const filters: Filter[] = ['all', 'mine', 'workspace', 'instance'];

/** Übersicht der Snippets: eigene, bürointern und instanzweit geteilte. */
export function SnippetsPage() {
  const { id } = useParams({ from: '/app/w/$id/snippets' });
  const { data: me } = useMe();
  const { data, isLoading } = useSnippets();
  const [filter, setFilter] = useState<Filter>('all');
  const [q, setQ] = useState('');
  const share = useShareSnippet();

  // Snippets dieses Workspace und die an alle der Instanz geteilten (auch aus anderen Büros).
  const here = (data ?? []).filter((s) => s.workspaceId === id || s.scope === 'instance');
  const fits = (s: SnippetDto, f: Filter) =>
    f === 'all' ? true : f === 'mine' ? s.owner?.id === me?.user.id : s.scope === f;
  const shown = matchSnippets(
    here.filter((s) => fits(s, filter)),
    q,
  );
  const count = (f: Filter) => here.filter((s) => fits(s, f)).length;
  const label = (f: Filter) =>
    f === 'all' ? t.snippets.all : f === 'mine' ? t.snippets.mine : t.snippets.scope[f];

  const copy = async (s: SnippetDto) => {
    try {
      const c = await fetchSnippetContent(s.id);
      await copyText(c.text);
      toast(t.snippets.copied, undefined, 2000);
    } catch (e) {
      toast(errorText(e));
    }
  };
  const setScope = (s: SnippetDto, scope: SnippetScope) =>
    share.mutate(
      { id: s.id, scope },
      {
        onSuccess: () => toast(t.snippets.scopeNow[scope], undefined, 2500),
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
          {filters.map((f) => (
            <button
              key={f}
              role="tab"
              aria-selected={filter === f}
              className={filter === f ? 'on' : ''}
              onClick={() => setFilter(f)}
            >
              {label(f)}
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
          const foreign = s.workspaceId !== id;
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
                    {foreign && <em className="snip-card-ws">{s.workspaceName}</em>}
                  </span>
                  <SnippetBadge scope={s.scope} />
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
                {s.canShare && (
                  <ScopeButton
                    compact
                    scope={s.scope}
                    workspaceName={s.workspaceName}
                    disabled={share.isPending}
                    onPick={(scope) => setScope(s, scope)}
                  />
                )}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
