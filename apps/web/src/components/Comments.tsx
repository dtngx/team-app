import { mentionPattern, type CommentDto, type RefOptionDto } from '@team-app/shared';
import { MessageSquare, Pencil, Trash2 } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { t } from '../i18n';
import { useCommentActions, useComments, useMentionable } from '../lib/comments';
import { useMe } from '../lib/queries';
import { ago } from '../lib/time';
import { avatarColor, initials } from '../lib/workspace';
import { Floating } from './database/Floating';

/** Text mit „@[id]“ als Teile: Text und Erwähnungen. */
export function renderBody(body: string, names: Record<string, string>, me?: string) {
  const parts: React.ReactNode[] = [];
  let last = 0;
  for (const m of body.matchAll(mentionPattern)) {
    if (m.index > last) parts.push(body.slice(last, m.index));
    const id = m[1]!;
    parts.push(
      <span key={m.index} className={`mention${id === me ? ' me' : ''}`}>
        @{names[id] ?? t.comments.unknown}
      </span>,
    );
    last = m.index + m[0].length;
  }
  if (last < body.length) parts.push(body.slice(last));
  return parts;
}

/** Gespeicherten Text zum Bearbeiten: „@[id]“ → „@Name“. */
export const toEditable = (c: CommentDto) =>
  c.body.replace(mentionPattern, (_, id: string) => `@${c.mentions[id] ?? t.comments.unknown}`);

/** „@Name“ der gewählten Personen → „@[id]“ (längste Namen zuerst). */
function toStored(text: string, picked: Map<string, string>) {
  let out = text;
  for (const [name, id] of [...picked].sort((a, b) => b[0].length - a[0].length)) {
    out = out.split(`@${name}`).join(`@[${id}]`);
  }
  return out.trim();
}

export function Avatar({ id, name }: { id: string; name: string }) {
  return (
    <span className="av" style={{ background: avatarColor(id) }} aria-hidden>
      {initials(name)}
    </span>
  );
}

/** Eingabefeld mit @Erwähnung (Auswahl der Personen, die die Seite lesen dürfen). */
export function Composer({
  pageId,
  initial = '',
  initialPicked,
  submitLabel,
  onSubmit,
  onCancel,
  autoFocus,
  placeholder,
}: {
  pageId: string;
  placeholder?: string;
  initial?: string;
  initialPicked?: Map<string, string>;
  submitLabel: string;
  onSubmit: (body: string) => void;
  onCancel?: () => void;
  autoFocus?: boolean;
}) {
  const [text, setText] = useState(initial);
  const [focused, setFocused] = useState(false);
  const [query, setQuery] = useState<{ start: number; q: string } | null>(null);
  const [active, setActive] = useState(0);
  const picked = useRef(new Map(initialPicked));
  const ref = useRef<HTMLTextAreaElement>(null);
  const { data: people = [] } = useMentionable(pageId, focused);

  const caretRef = useRef<number | null>(null);
  // Höhe an den Inhalt anpassen; Cursor nach einer Erwähnung direkt dahinter setzen.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = '0px';
    el.style.height = `${el.scrollHeight}px`;
    if (caretRef.current !== null) {
      el.setSelectionRange(caretRef.current, caretRef.current);
      caretRef.current = null;
    }
  }, [text]);
  useEffect(() => {
    if (autoFocus) ref.current?.focus();
  }, [autoFocus]);

  const matches: RefOptionDto[] = query
    ? people.filter((p) => p.name.toLowerCase().includes(query.q.toLowerCase())).slice(0, 6)
    : [];

  const detect = (value: string, caret: number) => {
    const m = /(^|\s)@([\p{L}\p{N}._-]*)$/u.exec(value.slice(0, caret));
    setQuery(m ? { start: caret - m[2]!.length - 1, q: m[2]! } : null);
    setActive(0);
  };

  const pick = (p: RefOptionDto) => {
    if (!query || !ref.current) return;
    const caret = ref.current.selectionStart;
    const next = `${text.slice(0, query.start)}@${p.name} ${text.slice(caret)}`;
    picked.current.set(p.name, p.id);
    caretRef.current = query.start + p.name.length + 2;
    setText(next);
    setQuery(null);
  };

  const submit = () => {
    const body = toStored(text, picked.current);
    if (!body) return;
    onSubmit(body);
    setText('');
    picked.current = new Map();
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (matches.length) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const d = e.key === 'ArrowDown' ? 1 : -1;
        setActive((a) => (a + d + matches.length) % matches.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        pick(matches[active]!);
        return;
      }
    }
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      submit();
    }
    if (e.key === 'Escape' && onCancel && !query) onCancel();
  };

  return (
    <div className={`composer${focused || text ? ' open' : ''}`}>
      <textarea
        ref={ref}
        rows={1}
        value={text}
        placeholder={placeholder ?? t.comments.placeholder}
        onFocus={() => setFocused(true)}
        onBlur={() => setTimeout(() => setQuery(null), 150)}
        onChange={(e) => {
          setText(e.target.value);
          detect(e.target.value, e.target.selectionStart);
        }}
        onKeyDown={onKey}
      />
      {(focused || text) && (
        <div className="composer-bar">
          <span className="composer-hint">{t.comments.hint}</span>
          {onCancel && (
            <button className="btn ghost sm" onClick={onCancel}>
              {t.comments.cancel}
            </button>
          )}
          <button className="btn primary sm" disabled={!text.trim()} onClick={submit}>
            {submitLabel}
          </button>
        </div>
      )}
      {query && matches.length > 0 && (
        <Floating
          anchor={ref.current}
          onClose={() => setQuery(null)}
          width={280}
          className="menu-pop"
        >
          <div className="pop-label">{t.comments.mention}</div>
          {matches.map((p, i) => (
            <button
              key={p.id}
              className={`item mention-item${i === active ? ' active' : ''}`}
              onMouseDown={(e) => (e.preventDefault(), pick(p))}
              onMouseEnter={() => setActive(i)}
            >
              <span className="av sm" style={{ background: avatarColor(p.id) }}>
                {initials(p.name)}
              </span>
              <span className="mention-name">{p.name}</span>
              {p.detail && <small>{p.detail}</small>}
            </button>
          ))}
        </Floating>
      )}
    </div>
  );
}

/** Kommentare unter einer Seite. */
export function Comments({ pageId, canComment }: { pageId: string; canComment: boolean }) {
  const { data: all = [] } = useComments(pageId);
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
                      onClick={() => actions.remove.mutate(c.id)}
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
                initial={toEditable(c)}
                initialPicked={new Map(Object.entries(c.mentions).map(([id, name]) => [name, id]))}
                submitLabel={t.comments.save}
                autoFocus
                onCancel={() => setEditing(null)}
                onSubmit={(body) => {
                  actions.edit.mutate({ id: c.id, body });
                  setEditing(null);
                }}
              />
            ) : (
              <p className="comment-body">{renderBody(c.body, c.mentions, me?.user.id)}</p>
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
