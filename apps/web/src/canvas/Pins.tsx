import type { CanvasAnchor, CommentDto } from '@team-app/shared';
import { AtSign, ExternalLink, TextQuote, Trash2, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { Avatar, Composer } from '../components/Comments';
import { MentionText } from '../components/Mention';
import { t } from '../i18n';
import { useCommentActions } from '../lib/comments';
import { ago } from '../lib/time';
import { avatarColor, initials } from '../lib/workspace';
import { confirmAction } from '../lib/confirm';

export type View = {
  scrollX: number;
  scrollY: number;
  zoom: number;
  width: number;
  height: number;
};
type Rect = { x: number; y: number; w: number; h: number };
/** Umriss von Elementen in Canvas-Koordinaten oder null, wenn es sie nicht mehr gibt. */
export type BoundsOf = (ids: string[]) => Rect | null;

const POP_W = 320;

/** Ort eines Fadens: Elemente (folgen beim Verschieben), sonst der gespeicherte Punkt/Bereich. */
const rectOf = (a: CanvasAnchor, bounds: BoundsOf): Rect =>
  (a.elements.length ? bounds(a.elements) : null) ?? { x: a.x, y: a.y, w: a.w, h: a.h };

const toScreen = (v: View, x: number, y: number) => ({
  x: (x + v.scrollX) * v.zoom,
  y: (y + v.scrollY) * v.zoom,
});

/** Markierung am Ort: rechts oben am Bereich, sonst am Punkt. */
const markerAt = (v: View, r: Rect) => toScreen(v, r.x + r.w, r.y);

function Area({ v, r, draft }: { v: View; r: Rect; draft?: boolean }) {
  if (r.w < 1 && r.h < 1) return null;
  const a = toScreen(v, r.x, r.y);
  const pad = 6;
  return (
    <div
      className={`pin-area${draft ? ' draft' : ''}`}
      style={{
        left: a.x - pad,
        top: a.y - pad,
        width: r.w * v.zoom + pad * 2,
        height: r.h * v.zoom + pad * 2,
      }}
    />
  );
}

/** Platz für ein Fenster neben der Markierung, innerhalb der Fläche. */
const popPos = (v: View, p: { x: number; y: number }) => ({
  left: Math.max(12, Math.min(p.x + 18, v.width - POP_W - 12)),
  top: Math.max(12, Math.min(p.y - 10, v.height - 260)),
});

type Props = {
  pageId: string;
  view: View;
  comments: CommentDto[];
  bounds: BoundsOf;
  me: { id: string; name: string } | null;
  canComment: boolean;
  visible: boolean;
  /** Erwähnungs-Werkzeug aktiv: Klick = Punkt, Ziehen = Bereich. */
  placing: boolean;
  onPlaced: () => void;
  /** Ausgewählte Elemente (für „Auswahl erwähnen“). */
  selection: string[];
  /** Ausgewählte PDF-Seite (Link aufs Original). */
  pdf: { url: string; page: number } | null;
  /** Text der Auswahl als Snippet speichern. */
  onSnippet?: () => void;
  draft: CanvasAnchor | null;
  setDraft: (a: CanvasAnchor | null) => void;
  open: string | null;
  setOpen: (id: string | null) => void;
  /** Nach dem Speichern: andere Teilnehmende benachrichtigen. */
  onChanged: () => void;
};

/** Erwähnungen im Canvas: Markierungen, Bereiche, Fäden mit Antworten. */
export function Pins(props: Props) {
  const { view: v, comments, bounds, draft, setDraft, open, setOpen } = props;
  const actions = useCommentActions(props.pageId, props.onChanged);
  const [hover, setHover] = useState<string | null>(null);

  const threads = useMemo(() => {
    const roots = comments.filter((c) => c.anchor && !c.parentId);
    return roots.map((root) => ({
      root,
      replies: comments.filter((c) => c.parentId === root.id),
    }));
  }, [comments]);

  // Ziehen im Erwähnungs-Modus
  const start = useRef<{ x: number; y: number } | null>(null);
  const [drag, setDrag] = useState<Rect | null>(null);
  const toScene = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    return {
      x: (e.clientX - box.left) / v.zoom - v.scrollX,
      y: (e.clientY - box.top) / v.zoom - v.scrollY,
    };
  };
  const rectFrom = (a: { x: number; y: number }, b: { x: number; y: number }): Rect => ({
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    w: Math.abs(a.x - b.x),
    h: Math.abs(a.y - b.y),
  });

  useEffect(() => {
    if (!props.placing && !draft) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setDraft(null);
        props.onPlaced();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [props.placing, draft, setDraft, props]);

  const openThread = threads.find((th) => th.root.id === open);
  const selRect = props.selection.length ? bounds(props.selection) : null;

  return (
    <div className="pins">
      {props.visible &&
        threads.map(({ root, replies }) => {
          const r = rectOf(root.anchor!, bounds);
          const p = markerAt(v, r);
          const on = open === root.id || hover === root.id;
          return (
            <div key={root.id}>
              {on && <Area v={v} r={r} />}
              <button
                className={`pin${open === root.id ? ' on' : ''}`}
                style={{ left: p.x, top: p.y }}
                onClick={() => setOpen(open === root.id ? null : root.id)}
                onMouseEnter={() => setHover(root.id)}
                onMouseLeave={() => setHover(null)}
                aria-label={root.author?.name ?? ''}
              >
                <span
                  className="pin-av"
                  style={{ background: root.author ? avatarColor(root.author.id) : undefined }}
                >
                  {root.author ? initials(root.author.name) : ''}
                </span>
                {replies.length > 0 && <span className="pin-count">{replies.length + 1}</span>}
              </button>
            </div>
          );
        })}

      {props.placing && (
        <div
          className="pin-capture"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            start.current = toScene(e);
            setDrag(null);
          }}
          onPointerMove={(e) => {
            if (!start.current) return;
            const r = rectFrom(start.current, toScene(e));
            if (r.w * v.zoom > 6 || r.h * v.zoom > 6) setDrag(r);
          }}
          onPointerUp={(e) => {
            if (!start.current) return;
            const end = toScene(e);
            const r = drag ? rectFrom(start.current, end) : { ...start.current, w: 0, h: 0 };
            start.current = null;
            setDrag(null);
            setDraft({ x: r.x, y: r.y, w: r.w, h: r.h, elements: [] });
            props.onPlaced();
          }}
        >
          <span className="pin-hint">{t.canvas.mentionHint}</span>
          {drag && <Area v={v} r={drag} draft />}
        </div>
      )}

      {/* Aktionen zur Auswahl: erwähnen, PDF öffnen */}
      {selRect &&
        !draft &&
        !props.placing &&
        (props.canComment || props.pdf || props.onSnippet) && (
          <div
            className="sel-bar"
            style={(() => {
              const a = toScreen(v, selRect.x, selRect.y + selRect.h);
              return {
                // Rechts neben den Eigenschaften (links) bleiben.
                left: Math.max(240, Math.min(a.x, v.width - 260)),
                top: Math.min(a.y + 14, v.height - 52),
              };
            })()}
          >
            {props.pdf && (
              <a
                className="sel-btn"
                href={`${props.pdf.url}#page=${props.pdf.page}`}
                target="_blank"
                rel="noreferrer"
              >
                <ExternalLink size={14} />
                {t.canvas.pdfOpenPage(props.pdf.page)}
              </a>
            )}
            {props.canComment && (
              <button
                className={`sel-btn${props.pdf ? '' : ' icon'}`}
                title={t.canvas.mentionSelection}
                aria-label={t.canvas.mentionSelection}
                onClick={() =>
                  setDraft({
                    x: selRect.x,
                    y: selRect.y,
                    w: selRect.w,
                    h: selRect.h,
                    elements: props.selection,
                  })
                }
              >
                <AtSign size={14} />
                {props.pdf && t.canvas.mentionSelection}
              </button>
            )}
            {props.onSnippet && (
              <button
                className="sel-btn icon"
                title={t.wiki.format.snippet}
                aria-label={t.wiki.format.snippet}
                onClick={props.onSnippet}
              >
                <TextQuote size={14} />
              </button>
            )}
          </div>
        )}

      {draft && props.me && (
        <>
          <Area v={v} r={rectOf(draft, bounds)} draft />
          {(() => {
            const p = markerAt(v, rectOf(draft, bounds));
            return (
              <>
                <span className="pin draft" style={{ left: p.x, top: p.y }}>
                  <span className="pin-av" style={{ background: avatarColor(props.me.id) }}>
                    {initials(props.me.name)}
                  </span>
                </span>
                <div className="pin-pop" style={popPos(v, p)}>
                  <Composer
                    pageId={props.pageId}
                    autoFocus
                    placeholder={t.canvas.mentionPlaceholder}
                    submitLabel={t.canvas.send}
                    onCancel={() => setDraft(null)}
                    onSubmit={(body) => {
                      const anchor = draft;
                      setDraft(null);
                      actions.add.mutate({ body, anchor }, { onSuccess: (r) => setOpen(r.id) });
                    }}
                  />
                </div>
              </>
            );
          })()}
        </>
      )}

      {openThread && props.visible && !draft && (
        <div
          className="pin-pop thread"
          style={popPos(v, markerAt(v, rectOf(openThread.root.anchor!, bounds)))}
        >
          <div className="pin-pop-head">
            <span>
              {openThread.replies.length
                ? t.canvas.replies(openThread.replies.length)
                : t.canvas.mentionTitle}
            </span>
            {openThread.root.canDelete && (
              <button
                className="icon-btn sm"
                title={t.canvas.deleteThread}
                onClick={async () => {
                  const id = openThread.root.id;
                  const ok = await confirmAction({
                    title: t.confirm.thread,
                    text: t.confirm.threadText,
                    confirm: t.confirm.delete,
                    danger: true,
                  });
                  if (!ok) return;
                  actions.remove.mutate(id);
                  setOpen(null);
                }}
              >
                <Trash2 />
              </button>
            )}
            <button className="icon-btn sm" onClick={() => setOpen(null)} aria-label="Schließen">
              <X />
            </button>
          </div>
          <div className="pin-msgs">
            {[openThread.root, ...openThread.replies].map((c) => (
              <article key={c.id} className="pin-msg">
                {c.author ? (
                  <Avatar id={c.author.id} name={c.author.name} />
                ) : (
                  <span className="av" />
                )}
                <div>
                  <div className="pin-msg-head">
                    <b>{c.author?.name ?? t.comments.unknown}</b>
                    <time dateTime={c.createdAt}>{ago(c.createdAt)}</time>
                    {c.id !== openThread.root.id && c.canDelete && (
                      <button
                        className="icon-btn sm pin-msg-del"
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
                  </div>
                  <p className="comment-body">
                    <MentionText text={c.body} refs={c.mentions} actions />
                  </p>
                </div>
              </article>
            ))}
          </div>
          {props.canComment && (
            <Composer
              pageId={props.pageId}
              placeholder={t.canvas.replyPlaceholder}
              submitLabel={t.canvas.reply}
              onSubmit={(body) => actions.add.mutate({ body, parentId: openThread.root.id })}
            />
          )}
        </div>
      )}
    </div>
  );
}
