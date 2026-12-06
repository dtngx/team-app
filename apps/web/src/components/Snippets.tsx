import { snippetScopes, type SnippetDto, type SnippetScope } from '@team-app/shared';
import { useNavigate } from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import { Check, ChevronDown, Globe, Lock, Plus, TextQuote, Users } from 'lucide-react';
import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { t } from '../i18n';
import { errorText } from '../lib/api';
import { useMe } from '../lib/queries';
import {
  closeSnippetDialog,
  createSnippet,
  fetchSnippetContent,
  fetchSnippets,
  matchSnippets,
  openSnippetDialog,
  snippetKeys,
  titleFrom,
  useSnippetDraft,
  type SnippetDraft,
} from '../lib/snippets';
import { toast } from '../lib/toast';
import { avatarColor, initials } from '../lib/workspace';
import { Floating } from './database/Floating';
import { Dialog } from './Dialog';
import { useWorkspace } from './Shell';

/* ------------------------------------------------------------------ */
/* Kleine Bausteine                                                   */
/* ------------------------------------------------------------------ */

/** Vektor-Icon je Freigabe: Schloss, Personen (Büro), Globus (Instanz). */
export function ScopeIcon({ scope, size = 14 }: { scope: SnippetScope; size?: number }) {
  const Icon = scope === 'private' ? Lock : scope === 'workspace' ? Users : Globe;
  return <Icon size={size} aria-hidden />;
}

/** Kennzeichen der Freigabe: Privat, Bürointern oder Instanz. */
export function SnippetBadge({ scope }: { scope: SnippetScope }) {
  return (
    <span className={`snip-badge ${scope}`}>
      <ScopeIcon scope={scope} size={11} />
      {t.snippets.scope[scope]}
    </span>
  );
}

/** Auswahl der Freigabe als Menü (drei Stufen mit Erklärung). */
export function ScopeMenu({
  anchor,
  scope,
  workspaceName,
  onPick,
  onClose,
}: {
  anchor: HTMLElement | null;
  scope: SnippetScope;
  workspaceName: string;
  onPick: (s: SnippetScope) => void;
  onClose: () => void;
}) {
  return (
    <Floating anchor={anchor} onClose={onClose} width={300} align="end" className="menu-pop">
      <div className="pop-meta">{t.snippets.scopeLabel}</div>
      {snippetScopes.map((s) => (
        <button
          key={s}
          className={`item snip-scope-item${s === scope ? ' on' : ''}`}
          onClick={() => {
            onClose();
            if (s !== scope) onPick(s);
          }}
        >
          <span className={`snip-scope-ic ${s}`}>
            <ScopeIcon scope={s} />
          </span>
          <span className="snip-scope-text">
            <b>{t.snippets.scope[s]}</b>
            <small>{t.snippets.scopeHint[s](workspaceName)}</small>
          </span>
          {s === scope && <Check size={14} className="snip-scope-check" aria-hidden />}
        </button>
      ))}
    </Floating>
  );
}

/** Knopf, der die Freigabe zeigt und das Menü öffnet. */
export function ScopeButton({
  scope,
  workspaceName,
  onPick,
  disabled,
  compact = false,
}: {
  scope: SnippetScope;
  workspaceName: string;
  onPick: (s: SnippetScope) => void;
  disabled?: boolean;
  /** Nur Icon (Karten der Übersicht). */
  compact?: boolean;
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const label = `${t.snippets.scopeLabel}: ${t.snippets.scope[scope]}`;
  return (
    <>
      <button
        className={compact ? 'icon-btn sm' : 'btn ghost sm'}
        title={label}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={Boolean(anchor)}
        disabled={disabled}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setAnchor(anchor ? null : e.currentTarget);
        }}
      >
        <ScopeIcon scope={scope} />
        {!compact && (
          <>
            {t.snippets.scope[scope]}
            <ChevronDown size={12} className="snip-scope-chev" aria-hidden />
          </>
        )}
      </button>
      {anchor && (
        <ScopeMenu
          anchor={anchor}
          scope={scope}
          workspaceName={workspaceName}
          onPick={onPick}
          onClose={() => setAnchor(null)}
        />
      )}
    </>
  );
}

export function OwnerAvatar({ owner, size = 'xs' }: { owner: SnippetDto['owner']; size?: string }) {
  if (!owner) return null;
  return (
    <span
      className={`av ${size}`}
      style={{ background: avatarColor(owner.id) }}
      title={owner.name}
      aria-hidden
    >
      {initials(owner.name)}
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* Auswahl mit Vorschau (Editor und Textfelder)                       */
/* ------------------------------------------------------------------ */

export type PickerHandle = { onKeyDown: (e: KeyboardEvent) => boolean };
type PickerProps = {
  items: SnippetDto[];
  query: string;
  loading?: boolean;
  onPick: (s: SnippetDto) => void;
  onCreate: () => void;
};

/** Liste der Snippets links, Vorschau des gewählten rechts, „Neues Snippet“ am Ende. */
export const SnippetPicker = forwardRef<PickerHandle, PickerProps>(
  function SnippetPicker(props, ref) {
    const [index, setIndex] = useState(0);
    const list = useRef<HTMLDivElement>(null);
    const n = props.items.length + 1;
    useEffect(() => setIndex(0), [props.items]);
    useEffect(() => {
      list.current?.querySelector('[data-on="true"]')?.scrollIntoView({ block: 'nearest' });
    }, [index]);
    const run = (i: number) => {
      const s = props.items[i];
      if (s) props.onPick(s);
      else props.onCreate();
    };

    useImperativeHandle(ref, () => ({
      onKeyDown: (e) => {
        if (e.key === 'ArrowDown') return (setIndex((i) => (i + 1) % n), true);
        if (e.key === 'ArrowUp') return (setIndex((i) => (i - 1 + n) % n), true);
        if (e.key === 'Enter' || e.key === 'Tab') return (run(index), true);
        return false;
      },
    }));

    const current = props.items[index];
    const q = props.query.trim();
    const item = (i: number, icon: ReactNode, label: ReactNode, extra?: ReactNode) => (
      <button
        key={i}
        type="button"
        role="option"
        aria-selected={i === index}
        data-on={i === index}
        className={`snip-item${i === index ? ' on' : ''}`}
        onMouseEnter={() => setIndex(i)}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => run(i)}
      >
        <span className="snip-item-ic">{icon}</span>
        <span className="snip-item-label">{label}</span>
        {extra}
      </button>
    );

    return (
      <div className="snip-picker" onMouseDown={(e) => e.preventDefault()}>
        <div className="snip-list" ref={list} role="listbox" aria-label={t.snippets.title}>
          <div className="snip-head">
            <TextQuote size={12} aria-hidden />
            {t.snippets.title}
          </div>
          {props.items.length === 0 && (
            <div className="snip-empty">{props.loading ? '…' : t.snippets.none}</div>
          )}
          {props.items.map((s, i) =>
            item(
              i,
              <TextQuote size={14} />,
              s.title || t.snippets.untitled,
              <span
                className={`snip-item-scope ${s.scope}`}
                title={t.snippets.scope[s.scope]}
                aria-label={t.snippets.scope[s.scope]}
              >
                <ScopeIcon scope={s.scope} size={12} />
              </span>,
            ),
          )}
          <div className="snip-sep" />
          {item(
            props.items.length,
            <Plus size={14} />,
            q ? t.snippets.newNamed(q) : t.snippets.new,
          )}
        </div>
        <div className="snip-preview" aria-hidden>
          {current ? (
            <>
              <div className="snip-preview-head">
                <b>{current.title || t.snippets.untitled}</b>
                <SnippetBadge scope={current.scope} />
              </div>
              <div className="snip-preview-text">{current.text.slice(0, 700) || '…'}</div>
              {current.owner && (
                <div className="snip-preview-foot">
                  <OwnerAvatar owner={current.owner} />
                  <span className="snip-preview-who">{current.owner.name}</span>
                  {current.scope === 'instance' && (
                    <span className="snip-preview-ws">{current.workspaceName}</span>
                  )}
                </div>
              )}
            </>
          ) : (
            <div className="snip-preview-empty">
              <Plus size={18} />
              <span>{t.snippets.hint}</span>
            </div>
          )}
        </div>
      </div>
    );
  },
);

/* ------------------------------------------------------------------ */
/* „;“ in Textfeldern: Kommentare, Canvas-Text                        */
/* ------------------------------------------------------------------ */

/** Textfelder mit Snippet-Auswahl: markiert mit data-snippets oder Canvas-Text. */
const accepts = (el: EventTarget | null): el is HTMLTextAreaElement =>
  el instanceof HTMLTextAreaElement &&
  (el.hasAttribute('data-snippets') || el.classList.contains('excalidraw-wysiwyg'));

const TRIGGER = /(^|\s);([\p{L}\p{N} ._-]{0,30})$/u;

/** Wert setzen, sodass React bzw. Excalidraw die Änderung mitbekommen. */
function setValue(el: HTMLTextAreaElement, value: string, caret: number) {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
  setter.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.setSelectionRange(caret, caret);
  requestAnimationFrame(() => el.setSelectionRange(caret, caret));
}

/**
 * Einmal in der Oberfläche: hört auf „;“ in passenden Textfeldern und zeigt die Auswahl.
 * Eingefügt wird der Klartext des Snippets.
 */
export function SnippetAssist() {
  const [state, setState] = useState<{
    el: HTMLTextAreaElement;
    start: number;
    q: string;
  } | null>(null);
  const [items, setItems] = useState<SnippetDto[]>([]);
  const [loading, setLoading] = useState(false);
  const picker = useRef<PickerHandle>(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  const { current } = useWorkspace();

  useEffect(() => {
    const onInput = (e: Event) => {
      const el = e.target;
      if (!accepts(el)) return;
      const caret = el.selectionStart;
      const m = TRIGGER.exec(el.value.slice(0, caret));
      // Leerzeichen nur nach Text (nicht direkt nach „;“).
      if (!m || m[2]!.startsWith(' ')) return setState(null);
      setState({ el, start: caret - m[2]!.length - 1, q: m[2]! });
    };
    const onKey = (e: KeyboardEvent) => {
      const s = stateRef.current;
      if (!s || e.target !== s.el) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        setState(null);
        return;
      }
      if (picker.current?.onKeyDown(e)) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    };
    const onBlur = (e: FocusEvent) => {
      if (e.target === stateRef.current?.el) setState(null);
    };
    document.addEventListener('input', onInput, true);
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('blur', onBlur, true);
    return () => {
      document.removeEventListener('input', onInput, true);
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('blur', onBlur, true);
    };
  }, []);

  const open = state !== null;
  useEffect(() => {
    if (!open) return;
    let stop = false;
    setLoading(true);
    fetchSnippets()
      .then((list) => !stop && setItems(list))
      .catch(() => {})
      .finally(() => !stop && setLoading(false));
    return () => {
      stop = true;
    };
  }, [open]);

  if (!state) return null;
  const hits = matchSnippets(items, state.q).slice(0, 30);

  const replace = (text: string) => {
    const { el, start } = state;
    const end = el.selectionStart;
    const next = `${el.value.slice(0, start)}${text}${el.value.slice(end)}`;
    setState(null);
    el.focus();
    setValue(el, next, start + text.length);
  };

  return (
    <Floating anchor={state.el} onClose={() => setState(null)} className="snip-pop">
      <SnippetPicker
        ref={picker}
        items={hits}
        query={state.q}
        loading={loading}
        onPick={(s) => {
          const { el, start } = state;
          replace('');
          void fetchSnippetContent(s.id)
            .then((c) => {
              const v = el.value;
              const at = Math.min(start, v.length);
              el.focus();
              setValue(el, `${v.slice(0, at)}${c.text}${v.slice(at)}`, at + c.text.length);
            })
            .catch((e: unknown) => toast(errorText(e)));
        }}
        onCreate={() => {
          const q = state.q.trim();
          replace('');
          openSnippetDialog({ workspaceId: current?.id, title: q });
        }}
      />
    </Floating>
  );
}

/* ------------------------------------------------------------------ */
/* Dialog „Neues Snippet“                                             */
/* ------------------------------------------------------------------ */

/** Einmal in der Oberfläche; geöffnet über openSnippetDialog() von überall. */
export function SnippetDialogHost() {
  const draft = useSnippetDraft();
  if (!draft) return null;
  return <SnippetDialog key={draft.seq} draft={draft} />;
}

function SnippetDialog({ draft }: { draft: SnippetDraft & { seq: number } }) {
  const { data: me } = useMe();
  const { current } = useWorkspace();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const fromSelection = Boolean(draft.content);
  const [title, setTitle] = useState(() => draft.title || titleFrom(draft.text ?? '') || '');
  const [text, setText] = useState(draft.text ?? '');
  const [scope, setScope] = useState<SnippetScope>('private');
  const [ws, setWs] = useState(draft.workspaceId ?? current?.id ?? me?.workspaces[0]?.id ?? '');
  const [busy, setBusy] = useState(false);
  const workspaces = me?.workspaces ?? [];
  const wsName = workspaces.find((w) => w.id === ws)?.name ?? '';

  const save = async () => {
    if (!title.trim() || !ws) return;
    setBusy(true);
    try {
      const { id } = await createSnippet({
        workspaceId: ws,
        title: title.trim(),
        scope,
        ...(fromSelection ? { content: draft.content } : { text }),
      });
      void qc.invalidateQueries({ queryKey: snippetKeys.list });
      closeSnippetDialog();
      draft.onCreated?.(id);
      toast(t.snippets.saved, {
        label: t.snippets.open,
        run: () => navigate({ to: '/w/$id/seite/$pageId', params: { id: ws, pageId: id } }),
      });
    } catch (e) {
      toast(errorText(e));
      setBusy(false);
    }
  };

  return (
    <Dialog
      title={t.snippets.new}
      onClose={closeSnippetDialog}
      foot={
        <>
          <button className="btn ghost" onClick={closeSnippetDialog}>
            {t.snippets.cancel}
          </button>
          <button
            className="btn primary"
            disabled={busy || !title.trim() || !ws}
            onClick={() => void save()}
          >
            {t.snippets.save}
          </button>
        </>
      }
    >
      <form
        className="snip-form"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <label className="snip-field">
          <span>{t.snippets.name}</span>
          <input
            className="input"
            value={title}
            autoFocus
            maxLength={200}
            placeholder={t.snippets.namePlaceholder}
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
        <div className="snip-field">
          <span>{fromSelection ? t.snippets.fromSelection : t.snippets.content}</span>
          {fromSelection ? (
            <div className="snip-quote">{draft.text || '…'}</div>
          ) : (
            <textarea
              className="input snip-text"
              value={text}
              rows={6}
              placeholder={t.snippets.contentPlaceholder}
              onChange={(e) => setText(e.target.value)}
            />
          )}
        </div>
        {workspaces.length > 1 && (
          <label className="snip-field">
            <span>{t.snippets.workspace}</span>
            <select className="select" value={ws} onChange={(e) => setWs(e.target.value)}>
              {workspaces.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="snip-field">
          <span id="snip-scope-label">{t.snippets.scopeLabel}</span>
          <div className="snip-scopes" role="radiogroup" aria-labelledby="snip-scope-label">
            {snippetScopes.map((s) => (
              <label key={s} className={`snip-scope${scope === s ? ' on' : ''}`}>
                <input
                  type="radio"
                  name="snip-scope"
                  value={s}
                  checked={scope === s}
                  onChange={() => setScope(s)}
                />
                <span className={`snip-scope-ic ${s}`}>
                  <ScopeIcon scope={s} />
                </span>
                <b>{t.snippets.scope[s]}</b>
              </label>
            ))}
          </div>
          <small className="snip-scope-hint">{t.snippets.scopeHint[scope](wsName)}</small>
        </div>
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
