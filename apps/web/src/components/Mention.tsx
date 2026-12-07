import {
  mentionPattern,
  mentionsToText,
  type MentionOptionDto,
  type MentionRef,
} from '@team-app/shared';
import { Link } from '@tanstack/react-router';
import { FileText, Lock } from 'lucide-react';
import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type TextareaHTMLAttributes,
} from 'react';
import { t } from '../i18n';
import { PageIcon } from '../lib/icons';
import { useMentionOptions } from '../lib/mentions';
import { useMe } from '../lib/queries';
import { avatarColor, initials } from '../lib/workspace';
import { Floating } from './database/Floating';
import { useWorkspace } from './Shell';
import { PersonChipMenu } from './TaskFromMention';

/* ------------------------------------------------------------------ */
/* Anzeige                                                            */
/* ------------------------------------------------------------------ */

/** Workspace für den Link: eigener Workspace der Seite, sonst der aktuelle. */
export function usePageWs() {
  const { data: me } = useMe();
  const { current } = useWorkspace();
  return (workspaceId?: string) =>
    workspaceId && me?.workspaces.some((w) => w.id === workspaceId)
      ? workspaceId
      : (current?.id ?? workspaceId ?? '');
}

/**
 * Eine Erwähnung als Chip: Person mit Kürzel, Seite mit Icon und Link.
 * text: umgebender Text; Personen bieten damit „Aufgabe anlegen“ an (wenn die Quelle bekannt ist).
 */
export function MentionChip({ r, plain, text }: { r: MentionRef; plain?: boolean; text?: string }) {
  const { data: me } = useMe();
  const wsFor = usePageWs();
  if (r.kind === 'person') {
    const chip = (
      <span className={`mention m-person${r.id === me?.user.id ? ' me' : ''}`}>
        {plain ? null : (
          <span className="av xs" style={{ background: avatarColor(r.id) }} aria-hidden>
            {initials(r.name)}
          </span>
        )}
        @{r.name}
      </span>
    );
    if (r.hidden || text === undefined) return chip;
    return (
      <PersonChipMenu person={{ id: r.id, name: r.name }} text={text}>
        {chip}
      </PersonChipMenu>
    );
  }
  if (r.hidden || !r.workspaceId) {
    return (
      <span className="mention m-page hidden" title={t.mention.noAccess}>
        <Lock size={12} aria-hidden />
        {t.mention.noAccess}
      </span>
    );
  }
  return (
    <Link
      to="/w/$id/seite/$pageId"
      params={{ id: wsFor(r.workspaceId), pageId: r.id }}
      className="mention m-page"
      onClick={(e) => e.stopPropagation()}
    >
      <PageIcon icon={r.icon} size={13} />
      <span>{r.name}</span>
    </Link>
  );
}

/** Text mit „@[…]“ anzeigen: Erwähnungen als Chips. */
export function MentionText({
  text,
  refs,
  actions,
}: {
  text: string;
  refs?: Record<string, MentionRef>;
  /** Personen-Chips mit Menü (z. B. „Aufgabe anlegen“) in Kommentaren. */
  actions?: boolean;
}) {
  const parts: ReactNode[] = [];
  const plainText = actions ? mentionsToText(text, refs ?? {}) : undefined;
  let last = 0;
  for (const m of text.matchAll(mentionPattern)) {
    if (m.index > last) parts.push(text.slice(last, m.index));
    const r = refs?.[m[1]!];
    parts.push(
      r ? (
        <MentionChip key={m.index} r={r} plain text={plainText} />
      ) : (
        <span key={m.index} className="mention pending">
          @…
        </span>
      ),
    );
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return <>{parts}</>;
}

/* ------------------------------------------------------------------ */
/* Auswahl                                                            */
/* ------------------------------------------------------------------ */

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '');

/** Treffer passend zur aktuellen Eingabe (die Antwort des Servers kann älter sein). */
export function matchOptions(items: MentionOptionDto[], q: string) {
  const n = norm(q.trim());
  if (!n) return items;
  return items.filter(
    (o) =>
      norm(o.name)
        .split(/[\s\-_./]+/)
        .some((w) => w.startsWith(n)) ||
      norm(o.name).startsWith(n) ||
      (o.kind === 'person' && norm(o.detail ?? '').startsWith(n)),
  );
}

export function MentionOptionIcon({ o }: { o: MentionOptionDto }) {
  return o.kind === 'person' ? (
    <span className="av sm" style={{ background: avatarColor(o.id) }} aria-hidden>
      {initials(o.name)}
    </span>
  ) : o.icon ? (
    <PageIcon icon={o.icon} size={15} />
  ) : (
    <FileText size={15} className="page-ic" aria-hidden />
  );
}

/** Liste der Treffer, gruppiert nach Personen und Seiten. */
export function MentionList({
  items,
  active,
  onPick,
  onHover,
  loading,
}: {
  items: MentionOptionDto[];
  active: number;
  onPick: (o: MentionOptionDto) => void;
  onHover: (i: number) => void;
  loading?: boolean;
}) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    list.current?.querySelector('[data-on="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [active]);
  if (!items.length) return <div className="pick-empty">{loading ? '…' : t.mention.none}</div>;
  let group = '';
  return (
    <div className="mention-list" ref={list} role="listbox">
      {items.map((o, i) => {
        const header = o.kind !== group ? (group = o.kind) : null;
        return (
          <div key={o.key}>
            {header && (
              <div className="pop-label">
                {o.kind === 'person' ? t.mention.people : t.mention.pages}
              </div>
            )}
            <button
              type="button"
              role="option"
              aria-selected={i === active}
              data-on={i === active}
              className={`item mention-item${i === active ? ' active' : ''}`}
              onMouseDown={(e) => (e.preventDefault(), onPick(o))}
              onMouseEnter={() => onHover(i)}
            >
              <MentionOptionIcon o={o} />
              <span className="mention-name">{o.name}</span>
              {o.detail && <small>{o.detail}</small>}
            </button>
          </div>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Eingabe mit @                                                      */
/* ------------------------------------------------------------------ */

/** Gespeicherten Text zum Bearbeiten: „@[key]“ → „@Name“, mit Zuordnung Name → key. */
export function toEditable(stored: string, refs: Record<string, MentionRef> = {}) {
  const picked = new Map<string, string>();
  const text = stored.replace(mentionPattern, (all, key: string) => {
    const r = refs[key];
    if (!r || r.hidden) return all;
    picked.set(r.name, key);
    return `@${r.name}`;
  });
  return { text, picked };
}

/** „@Name“ der gewählten Personen/Seiten → „@[key]“ (längste Namen zuerst). */
export function toStored(text: string, picked: Map<string, string>) {
  let out = text;
  for (const [name, key] of [...picked].sort((a, b) => b[0].length - a[0].length)) {
    out = out.split(`@${name}`).join(`@[${key}]`);
  }
  return out;
}

export type MentionInputHandle = { focus: () => void; el: HTMLTextAreaElement | null };

type InputProps = Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange'> & {
  /** Seite, auf der erwähnt wird (bestimmt, wer erwähnt werden kann). */
  pageId: string;
  /** Gespeicherter Text mit „@[…]“. */
  initial?: string;
  refs?: Record<string, MentionRef>;
  /** Neuer gespeicherter Text bei jeder Änderung. */
  onChange: (stored: string, plain: string) => void;
  /** Tasten, solange die Auswahl nicht offen ist. */
  onKey?: (e: KeyboardEvent<HTMLTextAreaElement>) => void;
  /** Höhe an den Inhalt anpassen. */
  autoSize?: boolean;
};

/** Textfeld mit @-Auswahl für Personen und Seiten (Kommentare, Textzellen). */
export const MentionInput = forwardRef<MentionInputHandle, InputProps>(function MentionInput(
  { pageId, initial = '', refs, onChange, onKey, autoSize = true, ...rest },
  handle,
) {
  const [{ text, picked }, setState] = useState(() => toEditable(initial, refs));
  const [query, setQuery] = useState<{ start: number; q: string } | null>(null);
  const [active, setActive] = useState(0);
  const ref = useRef<HTMLTextAreaElement>(null);
  const caretRef = useRef<number | null>(null);
  const { data = [], isFetching } = useMentionOptions(pageId, query ? query.q : null);

  useImperativeHandle(handle, () => ({ focus: () => ref.current?.focus(), el: ref.current }));

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (autoSize) {
      el.style.height = '0px';
      el.style.height = `${el.scrollHeight}px`;
    }
    if (caretRef.current !== null) {
      el.setSelectionRange(caretRef.current, caretRef.current);
      caretRef.current = null;
    }
  }, [text, autoSize]);

  const update = (next: string, map = picked) => {
    setState({ text: next, picked: map });
    onChange(toStored(next, map), next);
  };

  const detect = (value: string, caret: number) => {
    const m = /(^|[\s(])@([\p{L}\p{N}._-]{0,30})$/u.exec(value.slice(0, caret));
    const q = m ? m[2]! : null;
    setQuery(q !== null ? { start: caret - q.length - 1, q } : null);
    setActive(0);
  };

  const items = query ? matchOptions(data, query.q) : [];
  const pick = (o: MentionOptionDto) => {
    if (!query || !ref.current) return;
    const caret = ref.current.selectionStart;
    const next = `${text.slice(0, query.start)}@${o.name} ${text.slice(caret)}`;
    const map = new Map(picked);
    map.set(o.name, o.key);
    caretRef.current = query.start + o.name.length + 2;
    update(next, map);
    setQuery(null);
  };

  return (
    <>
      <textarea
        {...rest}
        ref={ref}
        data-snippets=""
        value={text}
        onChange={(e) => {
          update(e.target.value);
          detect(e.target.value, e.target.selectionStart);
        }}
        onBlur={(e) => {
          setTimeout(() => setQuery(null), 150);
          rest.onBlur?.(e);
        }}
        onKeyDown={(e) => {
          if (query && items.length) {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              const d = e.key === 'ArrowDown' ? 1 : -1;
              setActive((a) => (a + d + items.length) % items.length);
              return;
            }
            if (e.key === 'Enter' || e.key === 'Tab') {
              e.preventDefault();
              pick(items[active]!);
              return;
            }
          }
          if (query && e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            setQuery(null);
            return;
          }
          onKey?.(e);
        }}
      />
      {query && (items.length > 0 || isFetching) && (
        <Floating
          anchor={ref.current}
          onClose={() => setQuery(null)}
          width={300}
          className="menu-pop mention-pop"
        >
          <MentionList
            items={items}
            active={active}
            loading={isFetching}
            onPick={pick}
            onHover={setActive}
          />
        </Floating>
      )}
    </>
  );
});
