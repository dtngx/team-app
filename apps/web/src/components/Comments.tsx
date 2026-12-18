import { type CommentDto } from '@team-app/shared';
import { MessageSquare, Pencil, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { t } from '../i18n';
import { useCommentActions, useComments } from '../lib/comments';
import { useMe } from '../lib/queries';
import { ago } from '../lib/time';
import { avatarColor, initials } from '../lib/workspace';
import { MentionInput, MentionText, type MentionInputHandle } from './Mention';
import { confirmAction } from '../lib/confirm';

export function Avatar({ id, name }: { id: string; name: string }) {
  return (
    <span className="av" style={{ background: avatarColor(id) }} aria-hidden>
      {initials(name)}
    </span>
  );
}

/** Eingabefeld mit @Erwähnung von Personen (mit Leserecht) und Seiten. */
export function Composer({
  pageId,
  comment,
  submitLabel,
  onSubmit,
  onCancel,
  autoFocus,
  placeholder,
}: {
  pageId: string;
  placeholder?: string;
  /** Beim Bearbeiten: der bestehende Kommentar. */
  comment?: CommentDto;
  submitLabel: string;
  onSubmit: (body: string) => void;
  onCancel?: () => void;
  autoFocus?: boolean;
}) {
  const [stored, setStored] = useState(comment?.body ?? '');
  const [plain, setPlain] = useState(comment?.body ?? '');
  const [focused, setFocused] = useState(false);
  // Nach dem Senden neu aufbauen (leeres Feld, leere Zuordnung).
  const [round, setRound] = useState(0);
  const input = useRef<MentionInputHandle>(null);

  useEffect(() => {
    if (autoFocus) input.current?.focus();
  }, [autoFocus]);

  const submit = () => {
    const body = stored.trim();
    if (!body) return;
    onSubmit(body);
    setStored('');
    setPlain('');
    setRound((r) => r + 1);
    requestAnimationFrame(() => input.current?.focus());
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      submit();
    }
    if (e.key === 'Escape' && onCancel) onCancel();
  };

  return (
    <div className={`composer${focused || plain ? ' open' : ''}`}>
      <MentionInput
        key={round}
        ref={input}
        pageId={pageId}
        initial={comment?.body}
        refs={comment?.mentions}
        rows={1}
        placeholder={placeholder ?? t.comments.placeholder}
        onFocus={() => setFocused(true)}
        onChange={(s, p) => (setStored(s), setPlain(p))}
        onKey={onKey}
      />
      {(focused || plain) && (
        <div className="composer-bar">
          <span className="composer-hint">{t.comments.hint}</span>
          {onCancel && (
            <button className="btn ghost sm" onClick={onCancel}>
              {t.comments.cancel}
            </button>
          )}
          <button className="btn primary sm" disabled={!plain.trim()} onClick={submit}>
            {submitLabel}
          </button>
        </div>
      )}
    </div>
  );
}

/** Kommentare unter einer Seite. */
export function Comments({ pageId, canComment }: { pageId: string; canComment: boolean }) {
  const { data: all = [] } = useComments(pageId);
  // Erwähnungen im Canvas (mit Ort) und ihre Antworten erscheinen dort, nicht hier.
  const comments = all.filter((c) => !c.anchor && !c.parentId);
  const { data: me } = useMe();
  const actions = useCommentActions(pageId);
  const [editing, setEditing] = useState<string | null>(null);

  // Aus dem Eingang mit #kommentare: hierher scrollen.
  const root = useRef<HTMLElement>(null);
  useEffect(() => {
    if (window.location.hash === '#kommentare' && comments.length) {
      root.current?.scrollIntoView({ block: 'start' });
    }
  }, [comments.length]);

  if (!comments.length && !canComment) return null;
  return (
    <section className="comments" id="kommentare" ref={root}>
      <h2 className="comments-title">
        <MessageSquare size={14} />
        {t.comments.title}
        {comments.length > 0 && <span className="count">{comments.length}</span>}
      </h2>
      {comments.map((c) => (
        <article key={c.id} className="comment">
          {c.author ? <Avatar id={c.author.id} name={c.author.name} /> : <span className="av" />}
          <div className="comment-main">
            <div className="comment-head">
              <b>{c.author?.name ?? t.comments.unknown}</b>
              <time dateTime={c.createdAt} title={new Date(c.createdAt).toLocaleString('de-DE')}>
                {ago(c.createdAt)}
              </time>
              {c.editedAt && <span className="comment-edited">{t.comments.edited}</span>}
              {editing !== c.id && (c.canEdit || c.canDelete) && (
                <span className="comment-tools">
                  {c.canEdit && (
                    <button
                      className="icon-btn sm"
                      title={t.comments.edit}
                      onClick={() => setEditing(c.id)}
                    >
                      <Pencil />
                    </button>
                  )}
                  {c.canDelete && (
                    <button
                      className="icon-btn sm"
                      title={t.comments.delete}
                      onClick={async () => {
                        const ok = await confirmAction({
                          title: t.confirm.comment,
                          text: t.confirm.irreversible,
                          confirm: t.confirm.delete,
                          danger: true,
                        });
                        if (ok) actions.remove.mutate(c.id);
                      }}
                    >
                      <Trash2 />
                    </button>
                  )}
                </span>
              )}
            </div>
            {editing === c.id ? (
              <Composer
                pageId={pageId}
                comment={c}
                submitLabel={t.comments.save}
                autoFocus
                onCancel={() => setEditing(null)}
                onSubmit={(body) => {
                  actions.edit.mutate({ id: c.id, body });
                  setEditing(null);
                }}
              />
            ) : (
              <p className="comment-body">
                <MentionText text={c.body} refs={c.mentions} actions />
              </p>
            )}
          </div>
        </article>
      ))}
      {canComment && (
        <div className="comment new">
          {me && <Avatar id={me.user.id} name={me.user.name} />}
          <Composer
            pageId={pageId}
            submitLabel={t.comments.send}
            onSubmit={(body) => actions.add.mutate(body)}
          />
        </div>
      )}
    </section>
  );
}
