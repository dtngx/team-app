import {
  atLeast,
  pageLevels,
  type PageDto,
  type PageLevel,
  type SubjectType,
} from '@team-app/shared';
import { Building2, Lock, User, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { t } from '../i18n';
import { errorText } from '../lib/api';
import { useAccess, usePageActions } from '../lib/pages';
import { toast } from '../lib/toast';

type Grant = {
  subjectType: SubjectType;
  subjectId: string;
  name: string;
  detail: string | null;
  level: PageLevel;
};

/** Freigaben einer Seite: einschränken, an Workspaces oder Personen geben. */
export function ShareDialog({ page, onClose }: { page: PageDto; onClose: () => void }) {
  const { data } = useAccess(page.id);
  const { saveAccess } = usePageActions(page.workspaceId);
  const canManage = atLeast(page.level, 'full');
  const [restricted, setRestricted] = useState(false);
  const [grants, setGrants] = useState<Grant[]>([]);
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!data) return;
    setRestricted(data.restricted);
    setGrants(data.grants.filter((g) => !g.inheritedFrom));
  }, [data]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const options = useMemo(() => {
    if (!data) return [];
    const taken = new Set(grants.map((g) => `${g.subjectType}:${g.subjectId}`));
    const q = query.trim().toLowerCase();
    return [
      ...data.candidates.workspaces.map((w) => ({
        subjectType: 'workspace' as const,
        subjectId: w.id,
        name: w.name,
        detail: t.access.workspace,
      })),
      ...data.candidates.users.map((u) => ({
        subjectType: 'user' as const,
        subjectId: u.id,
        name: u.name,
        detail: u.email,
      })),
    ]
      .filter((o) => !taken.has(`${o.subjectType}:${o.subjectId}`))
      .filter((o) => !q || `${o.name} ${o.detail}`.toLowerCase().includes(q))
      .slice(0, 8);
  }, [data, grants, query]);

  const save = async () => {
    setError('');
    try {
      await saveAccess.mutateAsync({
        id: page.id,
        restricted,
        grants: grants.map(({ subjectType, subjectId, level }) => ({
          subjectType,
          subjectId,
          level,
        })),
      });
      toast(t.access.saved, undefined, 2500);
      onClose();
    } catch (e) {
      setError(errorText(e));
    }
  };

  const inherited = data?.grants.filter((g) => g.inheritedFrom) ?? [];
  const levelSelect = (value: PageLevel, onChange: (l: PageLevel) => void, disabled = false) => (
    <select
      className="select sm"
      value={value}
      disabled={disabled || !canManage}
      onChange={(e) => onChange(e.target.value as PageLevel)}
    >
      {pageLevels.map((l) => (
        <option key={l} value={l}>
          {t.access.levels[l]}
        </option>
      ))}
    </select>
  );

  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label={t.access.title}>
        <div className="dialog-head">
          <b>{t.access.title}</b>
          <button className="icon-btn" onClick={onClose} aria-label={t.history.close}>
            <X />
          </button>
        </div>
        {!data ? (
          <p className="muted pad">{t.app.loading}</p>
        ) : (
          <div className="dialog-body">
            {data.private ? (
              <div className="callout">
                <Lock size={16} />
                <span>{t.access.private}</span>
              </div>
            ) : (
              <div className="share-row">
                <span className="share-ic">
                  <Building2 size={16} />
                </span>
                <span className="share-name">
                  {t.access.workspaceAll(data.workspaceName)}
                  <small>{restricted ? t.access.restrictedHint : t.access.workspaceAllHint}</small>
                </span>
                <select
                  className="select sm"
                  value={restricted ? 'restricted' : 'open'}
                  disabled={!canManage}
                  onChange={(e) => setRestricted(e.target.value === 'restricted')}
                >
                  <option value="open">{t.access.levels.edit}</option>
                  <option value="restricted">{t.access.restricted}</option>
                </select>
              </div>
            )}
            {data.restrictedAbove && <p className="note">{t.access.restrictedAbove}</p>}

            {canManage && (
              <div className="share-add">
                <input
                  className="input"
                  placeholder={t.access.add}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
                {query && options.length > 0 && (
                  <div className="share-options">
                    {options.map((o) => (
                      <button
                        key={`${o.subjectType}:${o.subjectId}`}
                        onClick={() => {
                          setGrants((g) => [
                            ...g,
                            { ...o, level: o.subjectType === 'workspace' ? 'read' : 'edit' },
                          ]);
                          setQuery('');
                        }}
                      >
                        {o.subjectType === 'workspace' ? (
                          <Building2 size={14} />
                        ) : (
                          <User size={14} />
                        )}
                        <span>{o.name}</span>
                        <small>{o.detail}</small>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {grants.length === 0 && inherited.length === 0 && (
              <p className="muted">{t.access.none}</p>
            )}
            {grants.map((g, i) => (
              <div className="share-row" key={`${g.subjectType}:${g.subjectId}`}>
                <span className="share-ic">
                  {g.subjectType === 'workspace' ? <Building2 size={16} /> : <User size={16} />}
                </span>
                <span className="share-name">
                  {g.name}
                  {g.detail && <small>{g.detail}</small>}
                </span>
                {levelSelect(g.level, (l) =>
                  setGrants((list) => list.map((x, j) => (j === i ? { ...x, level: l } : x))),
                )}
                {canManage && (
                  <button
                    className="icon-btn"
                    title={t.access.remove}
                    onClick={() => setGrants((list) => list.filter((_, j) => j !== i))}
                  >
                    <X />
                  </button>
                )}
              </div>
            ))}
            {inherited.map((g) => (
              <div
                className="share-row inherited"
                key={`i-${g.subjectType}:${g.subjectId}:${g.inheritedFrom!.id}`}
              >
                <span className="share-ic">
                  {g.subjectType === 'workspace' ? <Building2 size={16} /> : <User size={16} />}
                </span>
                <span className="share-name">
                  {g.name}
                  <small>{t.access.inherited(g.inheritedFrom!.title || t.wiki.untitled)}</small>
                </span>
                <span className="muted">{t.access.levels[g.level]}</span>
              </div>
            ))}

            {error && <p className="error">{error}</p>}
            {!canManage && <p className="note">{t.access.readOnlyHint}</p>}
          </div>
        )}
        {canManage && data && (
          <div className="dialog-foot">
            <button
              className="btn primary"
              onClick={() => void save()}
              disabled={saveAccess.isPending}
            >
              {t.access.save}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
